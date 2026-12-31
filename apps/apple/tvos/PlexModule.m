#import <CommonCrypto/CommonKeyDerivation.h>
#import <CommonCrypto/CommonCryptoError.h>
#import <React/RCTEventEmitter.h>
#import <React/RCTBridgeModule.h>
#import "Plex.h"
#import <ifaddrs.h>
#import <arpa/inet.h>
#import <net/if.h>

static NSString *profileInterfaces(void) {
    struct ifaddrs *head = NULL;
    if (getifaddrs(&head) != 0) return @"";
    NSMutableArray<NSString *> *addresses = [NSMutableArray array];
    for (struct ifaddrs *p = head; p; p = p->ifa_next) {
        if (!p->ifa_addr || p->ifa_addr->sa_family != AF_INET ||
            !(p->ifa_flags & IFF_UP) || (p->ifa_flags & IFF_LOOPBACK) ||
            strncmp(p->ifa_name, "en", 2) != 0) continue;
        char address[INET_ADDRSTRLEN];
        if (inet_ntop(AF_INET, &((struct sockaddr_in *)p->ifa_addr)->sin_addr, address, sizeof(address)))
            [addresses addObject:[NSString stringWithUTF8String:address]];
    }
    freeifaddrs(head);
    return [addresses componentsJoinedByString:@","];
}

@interface PlexControl : RCTEventEmitter <RCTBridgeModule>
@end

@implementation PlexControl
RCT_EXPORT_MODULE()
RCT_EXPORT_METHOD(profileRequest:(NSString *)request resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject) {
    static dispatch_queue_t worker;
    static dispatch_once_t once;
    dispatch_once(&once, ^{worker=dispatch_queue_create("felzy.profiles",DISPATCH_QUEUE_SERIAL);});
    dispatch_async(worker, ^{
        NSDictionary *args=[NSJSONSerialization JSONObjectWithData:[request dataUsingEncoding:NSUTF8StringEncoding] options:0 error:NULL];
        NSUserDefaults *prefs=NSUserDefaults.standardUserDefaults;
        NSString *raw=[prefs stringForKey:@"localProfilesV1"] ?: @"";
        NSString *op=args[@"op"];
        if ([op isEqual:@"sync"]) {
            resolve([FelzyProfileExchange request:request interfaces:profileInterfaces()]);
            return;
        }
        if([op isEqual:@"read"]){resolve(raw);return;}
        if([op isEqual:@"random"]){
            resolve([[NSUUID.UUID.UUIDString lowercaseString] stringByReplacingOccurrencesOfString:@"-" withString:@""]);
            return;
        }
        if([op isEqual:@"derive"]){
            NSString *pin=args[@"pin"],*salt=args[@"salt"];
            if([pin isKindOfClass:NSString.class] && [salt isKindOfClass:NSString.class] &&
               pin.length>=4 && pin.length<=8 && salt.length==32){
                unsigned char bytes[32];
                int status=CCKeyDerivationPBKDF(kCCPBKDF2,pin.UTF8String,strlen(pin.UTF8String),
                    (const unsigned char *)salt.UTF8String,strlen(salt.UTF8String),kCCPRFHmacAlgSHA256,600000,bytes,sizeof(bytes));
                if(status==kCCSuccess){
                    resolve([[NSData dataWithBytes:bytes length:sizeof(bytes)] base64EncodedStringWithOptions:0]);
                    return;
                }
            }
        }
        if([op isEqual:@"write"]){
            NSString *data=args[@"data"];
            NSDictionary *next=[NSJSONSerialization JSONObjectWithData:[data dataUsingEncoding:NSUTF8StringEncoding] options:0 error:NULL];
            NSDictionary *before=raw.length?[NSJSONSerialization JSONObjectWithData:[raw dataUsingEncoding:NSUTF8StringEncoding] options:0 error:NULL]:nil;
            NSInteger revision=[args[@"revision"] integerValue];
            if(data.length<=2097152 && [before[@"revision"] integerValue]==revision &&
               [next[@"revision"] integerValue]==revision+1 && [next[@"version"] integerValue]==1){
                [prefs setObject:data forKey:@"localProfilesV1"];
                resolve(@"");
                return;
            }
        }
        reject(@"profile",@"Profile operation unavailable",nil);
    });
}
+ (BOOL)requiresMainQueueSetup { return YES; }
- (dispatch_queue_t)methodQueue { return dispatch_get_main_queue(); }
- (NSArray *)supportedEvents { return @[@"FelzyPlexChanged", @"FelzyRemoteSelection"]; }
- (void)remoteSelection:(NSNotification *)note {
    [self sendEventWithName:@"FelzyRemoteSelection" body:note.object];
}
- (void)startObserving {
    [NSNotificationCenter.defaultCenter addObserver:self selector:@selector(remoteSelection:)
        name:@"FelzyRemoteSelection" object:nil];
    [NSNotificationCenter.defaultCenter addObserver:self selector:@selector(refresh:)
        name:@"FelzyPlexChanged" object:nil];
}
- (void)stopObserving {
    [NSNotificationCenter.defaultCenter removeObserver:self name:@"FelzyRemoteSelection" object:nil];
    [NSNotificationCenter.defaultCenter removeObserver:self name:@"FelzyPlexChanged" object:nil];
}
- (void)refresh:(NSNotification *)note {
    [self sendEventWithName:@"FelzyPlexChanged" body:FelzyPlex.snapshot];
}
RCT_EXPORT_METHOD(signIn:(NSString *)address user:(NSString *)user password:(NSString *)password) {
    [FelzyPlex signIn:address user:user password:password];
}
RCT_EXPORT_METHOD(command:(NSString *)key) { [FelzyPlex command:key]; }
RCT_EXPORT_METHOD(tracks:(NSArray *)sound captions:(NSArray *)captions) {
    [FelzyPlex tracks:sound captions:captions];
}
RCT_EXPORT_METHOD(progress:(double)seconds width:(NSInteger)width) {
    [FelzyPlex progress:seconds width:width];
}
@end

#import <React/RCTViewManager.h>
#if TARGET_OS_IOS && !TARGET_OS_TV
// UIKit resolves tap counts before React receives an action. A seek must
// never dispatch a single tap that toggles the overlay.
@interface FelzyPlaybackSurface : UIView
@property (nonatomic, copy) RCTDirectEventBlock onSurfaceTap;
@end

@implementation FelzyPlaybackSurface
- (instancetype)initWithFrame:(CGRect)frame {
    if ((self = [super initWithFrame:frame])) {
        self.isAccessibilityElement = YES;
        self.accessibilityLabel = @"Playback Controls";
        self.accessibilityTraits = UIAccessibilityTraitButton;
        UITapGestureRecognizer *single = [[UITapGestureRecognizer alloc] initWithTarget:self action:@selector(singleTap:)];
        UITapGestureRecognizer *pair = [[UITapGestureRecognizer alloc] initWithTarget:self action:@selector(doubleTap:)];
        pair.numberOfTapsRequired = 2;
        [single requireGestureRecognizerToFail:pair];
        [self addGestureRecognizer:single];
        [self addGestureRecognizer:pair];
    }
    return self;
}
- (BOOL)accessibilityActivate {
    if (!self.onSurfaceTap) return NO;
    self.onSurfaceTap(@{@"direction": @0});
    return YES;
}
- (void)singleTap:(UITapGestureRecognizer *)tap {
    [self accessibilityActivate];
}
- (void)doubleTap:(UITapGestureRecognizer *)tap {
    BOOL left = [tap locationInView:self].x < CGRectGetMidX(self.bounds);
    if (self.onSurfaceTap) self.onSurfaceTap(@{@"direction": left ? @(-1) : @1});
}
@end

@interface FelzyPlaybackSurfaceManager : RCTViewManager
@end
@implementation FelzyPlaybackSurfaceManager
RCT_EXPORT_MODULE(FelzyPlaybackSurface)
RCT_EXPORT_VIEW_PROPERTY(onSurfaceTap, RCTDirectEventBlock)
- (UIView *)view { return [[FelzyPlaybackSurface alloc] initWithFrame:CGRectZero]; }
@end
#endif

@interface FelzyHomeArtManager : RCTViewManager
@end
@implementation FelzyHomeArtManager
RCT_EXPORT_MODULE(FelzyHomeArt)
RCT_EXPORT_VIEW_PROPERTY(handle, NSString)
RCT_EXPORT_VIEW_PROPERTY(blurred, BOOL)
RCT_EXPORT_VIEW_PROPERTY(onReady, RCTDirectEventBlock)
- (UIView *)view { return [[NSClassFromString(@"FelzyHomeArt") alloc] initWithFrame:CGRectZero]; }
@end

@interface FelzyMpvManager : RCTViewManager
@end
@implementation FelzyMpvManager
RCT_EXPORT_MODULE(FelzyMpv)
RCT_EXPORT_VIEW_PROPERTY(config, NSDictionary)
RCT_EXPORT_VIEW_PROPERTY(onFinish, RCTDirectEventBlock)
RCT_EXPORT_VIEW_PROPERTY(onDiagnostics, RCTDirectEventBlock)
- (UIView *)view { return [[NSClassFromString(@"FelzyMpv") alloc] initWithFrame:CGRectZero]; }
@end
