#import <React/RCTEventEmitter.h>
#import <React/RCTBridgeModule.h>
#import "Plex.h"

@interface PlexControl : RCTEventEmitter <RCTBridgeModule>
@end

@implementation PlexControl
RCT_EXPORT_MODULE()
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
@interface FelzyHomeArtManager : RCTViewManager
@end
@implementation FelzyHomeArtManager
RCT_EXPORT_MODULE(FelzyHomeArt)
RCT_EXPORT_VIEW_PROPERTY(handle, NSString)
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
