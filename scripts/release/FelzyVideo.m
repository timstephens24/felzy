// Electron main process only. The NSView pointer never crosses renderer IPC.
#define GL_SILENCE_DEPRECATION
#import <Cocoa/Cocoa.h>
#import <OpenGL/gl3.h>
#include <dlfcn.h>
#include <fcntl.h>
#include <sys/socket.h>
#include <unistd.h>
#include <node_api.h>
#include <mpv/client.h>
#include <mpv/render_gl.h>

@interface FelzyVideo : NSOpenGLView {
@public
    unsigned frames;
    mpv_handle *player;
    mpv_render_context *renderer;
}
- (void)finish;
@end

static void *lookup(void *unused, const char *name) {
    return dlsym(RTLD_DEFAULT, name);
}

// mpv may signal from a decoder thread. Retain the view until this block
// completes and ignore frames queued before the controller detached it.
static void frameReady(void *ctx) {
    FelzyVideo *view = (__bridge FelzyVideo *)ctx;
    dispatch_async(dispatch_get_main_queue(), ^{
        if (view->renderer) {
            mpv_render_context_update(view->renderer);
            [view setNeedsDisplay:YES];
        }
    });
}

@implementation FelzyVideo
- (BOOL)isOpaque { return YES; }
- (void)reshape {
    [super reshape];
    [self setNeedsDisplay:YES];
}
- (void)drawRect:(NSRect)rect {
    NSOpenGLContext *previous = [NSOpenGLContext currentContext];
    [self.openGLContext makeCurrentContext];
    if (renderer) {
        NSRect pixels = [self convertRectToBacking:self.bounds];
        mpv_opengl_fbo fbo = {0, (int)pixels.size.width, (int)pixels.size.height, 0};
        int flip = 1, wait = 0;
        mpv_render_param params[] = {
            {MPV_RENDER_PARAM_OPENGL_FBO, &fbo},
            {MPV_RENDER_PARAM_FLIP_Y, &flip},
            {MPV_RENDER_PARAM_BLOCK_FOR_TARGET_TIME, &wait},
            {0}
        };
        if (fbo.w && fbo.h && mpv_render_context_render(renderer, params) >= 0)
            frames++;
    } else {
        glClearColor(0,0,0,1);
        glClear(GL_COLOR_BUFFER_BIT);
    }
    [self.openGLContext flushBuffer];
    if (previous) [previous makeCurrentContext]; else [NSOpenGLContext clearCurrentContext];
}
- (void)finish {
    if (renderer) {
        NSOpenGLContext *previous = [NSOpenGLContext currentContext];
        [self.openGLContext makeCurrentContext];
        mpv_render_context_set_update_callback(renderer, NULL, NULL);
        mpv_render_context_free(renderer);
        renderer = NULL;
        if (previous) [previous makeCurrentContext]; else [NSOpenGLContext clearCurrentContext];
    }
    [self removeFromSuperview];
    if (player) {
        mpv_handle *handle = player;
        player = NULL;
        dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED,0), ^{
            mpv_terminate_destroy(handle);
        });
    }
}
@end

// The main process serializes playback. Never keep a raw NSView pointer
// after stop, including during navigation or window destruction.
static FelzyVideo *active;
static napi_value stop(napi_env env, napi_callback_info info) {
    [active finish];
    active = nil;
    return NULL;
}
static napi_value fail(napi_env env, const char *message) {
    [active finish];
    active = nil;
    napi_throw_error(env, NULL, message);
    return NULL;
}
static napi_value start(napi_env env, napi_callback_info info) {
    size_t count = 2, size = 0;
    napi_value args[2], result;
    void *bytes = NULL;
    uint32_t length = 0;
    if (active || ![NSThread isMainThread] ||
        napi_get_cb_info(env,info,&count,args,NULL,NULL)!=napi_ok || count!=2 ||
        napi_get_buffer_info(env,args[0],&bytes,&size)!=napi_ok || size!=sizeof(void*) ||
        napi_get_array_length(env,args[1],&length)!=napi_ok || length%2) {
        napi_throw_error(env,NULL,"Invalid video surface");
        return NULL;
    }
    NSView *host = (__bridge NSView *)*(void **)bytes;
    if (!host.window) return fail(env,"Detached video surface");
    NSOpenGLPixelFormatAttribute attrs[] = {
        NSOpenGLPFAOpenGLProfile,NSOpenGLProfileVersion3_2Core,
        NSOpenGLPFAAccelerated,NSOpenGLPFADoubleBuffer,NSOpenGLPFAColorSize,24,0
    };
    NSOpenGLPixelFormat *fmt = [[NSOpenGLPixelFormat alloc] initWithAttributes:attrs];
    if (!fmt) return fail(env,"OpenGL pixel format unavailable");
    active = [[FelzyVideo alloc] initWithFrame:host.bounds pixelFormat:fmt];
    if (!active || !active.openGLContext) return fail(env,"OpenGL unavailable");
    active.wantsBestResolutionOpenGLSurface = YES;
    active.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
    [host addSubview:active positioned:NSWindowAbove relativeTo:nil];
    mpv_handle *mp = active->player = mpv_create();
    if (!mp) return fail(env,"Cannot create libmpv");
    for (uint32_t i=0; i<length; i+=2) {
        napi_value key,value;
        char name[128], text[4096];
        if (napi_get_element(env,args[1],i,&key)!=napi_ok ||
            napi_get_element(env,args[1],i+1,&value)!=napi_ok ||
            napi_get_value_string_utf8(env,key,name,sizeof(name),NULL)!=napi_ok ||
            napi_get_value_string_utf8(env,value,text,sizeof(text),NULL)!=napi_ok)
            return fail(env,"Invalid player options");
        if (mpv_set_option_string(mp,name,text)<0)
            NSLog(@"Felzy unsupported mpv option %s",name);
    }
    int fd[2];
    if (socketpair(AF_UNIX,SOCK_STREAM,0,fd)) return fail(env,"Cannot create private player channel");
    fcntl(fd[0],F_SETFD,FD_CLOEXEC);
    fcntl(fd[1],F_SETFD,FD_CLOEXEC);
    char ipc[48];
    snprintf(ipc,sizeof(ipc),"fd://%d",fd[1]);
    if (mpv_set_option_string(mp,"vo","libmpv")<0 ||
        mpv_set_option_string(mp,"idle","yes")<0 ||
        mpv_set_option_string(mp,"input-ipc-client",ipc)<0) {
        close(fd[0]); close(fd[1]);
        return fail(env,"Cannot configure libmpv");
    }
    if (mpv_initialize(mp)<0) {
        close(fd[0]);
        return fail(env,"Cannot initialize libmpv");
    }
    NSOpenGLContext *previous = [NSOpenGLContext currentContext];
    [active.openGLContext makeCurrentContext];
    mpv_opengl_init_params gl = {lookup,NULL};
    mpv_render_param params[] = {
        {MPV_RENDER_PARAM_API_TYPE,MPV_RENDER_API_TYPE_OPENGL},
        {MPV_RENDER_PARAM_OPENGL_INIT_PARAMS,&gl},
        {0}
    };
    int rc = mpv_render_context_create(&active->renderer,mp,params);
    if (previous) [previous makeCurrentContext]; else [NSOpenGLContext clearCurrentContext];
    if (rc<0) {
        close(fd[0]);
        return fail(env,"Cannot initialize libmpv renderer");
    }
    mpv_render_context_set_update_callback(active->renderer,frameReady,(__bridge void *)active);
    napi_create_int32(env,fd[0],&result);
    return result;
}
// Only count successful frame submissions on the visible host surface.
static napi_value frames(napi_env env, napi_callback_info info) {
    napi_value result;
    BOOL visible = active && active.window.isVisible && !active.isHiddenOrHasHiddenAncestor &&
        !NSIsEmptyRect(active.visibleRect);
    napi_create_uint32(env, visible ? active->frames : 0, &result);
    return result;
}
static napi_value init(napi_env env, napi_value exports) {
    napi_property_descriptor api[] = {
        {"frames",NULL,frames,NULL,NULL,NULL,napi_default,NULL},
        {"start",NULL,start,NULL,NULL,NULL,napi_default,NULL},
        {"stop",NULL,stop,NULL,NULL,NULL,napi_default,NULL}
    };
    napi_define_properties(env,exports,3,api);
    return exports;
}
NAPI_MODULE(felzy_video, init)
