// Disposable test host only. Read just the test application's two windows.
// Return a color fraction, never export or store any image data.
#import <Cocoa/Cocoa.h>
#import <ScreenCaptureKit/ScreenCaptureKit.h>
#include <node_api.h>

static void measure(CGWindowID number, void (^done)(double)) {
    [SCShareableContent getCurrentProcessShareableContentWithCompletionHandler:
        ^(SCShareableContent *content, NSError *error) {
        for (SCWindow *window in content.windows) {
            if (window.windowID != number) continue;
            SCContentFilter *filter = [[SCContentFilter alloc] initWithDesktopIndependentWindow:window];
            SCStreamConfiguration *config = [SCStreamConfiguration new];
            config.width = 160;
            config.height = 90;
            config.showsCursor = NO;
            config.ignoreShadowsSingleWindow = YES;
            [SCScreenshotManager captureImageWithFilter:filter configuration:config
                completionHandler:^(CGImageRef image, NSError *failure) {
                if (!image) {
                    NSLog(@"Test window capture failed: %@",failure.localizedDescription);
                    done(-1);
                    return;
                }
                unsigned char rgba[90][160][4] = {0};
                CGColorSpaceRef space = CGColorSpaceCreateDeviceRGB();
                CGContextRef ctx = CGBitmapContextCreate(rgba,160,90,8,640,space,
                    kCGImageAlphaPremultipliedLast | kCGBitmapByteOrder32Big);
                CGColorSpaceRelease(space);
                CGContextDrawImage(ctx,CGRectMake(0,0,160,90),image);
                CGContextRelease(ctx);
                int colored = 0;
                for (int y=0; y<90; y++) for (int x=0; x<160; x++) {
                    unsigned char *p = rgba[y][x];
                    if (MAX(p[0],MAX(p[1],p[2])) - MIN(p[0],MIN(p[1],p[2])) > 120) colored++;
                }
                done(colored / 14400.0);
            }];
            return;
        }
        done(-1);
    }];
}

static napi_value picture(napi_env env, napi_callback_info info) {
    size_t count=1, size=0;
    napi_value handle, promise;
    void *bytes=NULL;
    if (napi_get_cb_info(env,info,&count,&handle,NULL,NULL)!=napi_ok || count!=1 ||
        napi_get_buffer_info(env,handle,&bytes,&size)!=napi_ok || size!=sizeof(void *)) {
        napi_throw_error(env,NULL,"Invalid test window");
        return NULL;
    }
    NSView *view=(__bridge NSView *)*(void **)bytes;
    napi_deferred deferred;
    napi_create_promise(env,&deferred,&promise);
    measure((CGWindowID)view.window.windowNumber, ^(double fraction) {
        dispatch_async(dispatch_get_main_queue(), ^{
            napi_handle_scope scope;
            napi_open_handle_scope(env,&scope);
            napi_value value;
            napi_create_double(env,fraction,&value);
            napi_resolve_deferred(env,deferred,value);
            napi_close_handle_scope(env,scope);
        });
    });
    return promise;
}

static napi_value init(napi_env env,napi_value exports) {
    napi_value fn;
    napi_create_function(env,"picture",NAPI_AUTO_LENGTH,picture,NULL,&fn);
    return fn;
}
NAPI_MODULE(test_picture,init)
