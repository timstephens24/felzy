#import <XCTest/XCTest.h>

@interface Remote : XCTestCase
@end

@implementation Remote
// Uses the currently selected account and changes playback history.
- (void)testSharedPlaybackReact
{
    self.continueAfterFailure = NO;
    XCUIApplication *app = [[XCUIApplication alloc] initWithBundleIdentifier:@"com.timstephens24.felzy.tvoslab"];
    [app activate];
    XCUIRemote *remote = XCUIRemote.sharedRemote;
    XCUIElementQuery *elements = [app descendantsMatchingType:XCUIElementTypeAny];
    XCTAssertTrue([elements[@"shared-home"].firstMatch waitForExistenceWithTimeout:30]);
    [NSThread sleepForTimeInterval:1];
    [remote pressButton:XCUIRemoteButtonDown];
    [NSThread sleepForTimeInterval:0.5];
    [remote pressButton:XCUIRemoteButtonSelect];
    [NSThread sleepForTimeInterval:0.7];
    [remote pressButton:XCUIRemoteButtonSelect];
    XCTAssertTrue([elements[@"video-progress"].firstMatch waitForExistenceWithTimeout:50]);
    [NSThread sleepForTimeInterval:2];
    [remote pressButton:XCUIRemoteButtonMenu];
    XCTAssertTrue([elements[@"shared-home"].firstMatch waitForExistenceWithTimeout:10]);
}
- (void)testSharedHomeReact
{
    self.continueAfterFailure = NO;
    XCUIApplication *app = [[XCUIApplication alloc] initWithBundleIdentifier:@"com.timstephens24.felzy.tvoslab"];
    [app activate];
    XCUIRemote *remote = XCUIRemote.sharedRemote;
    void (^screen)(NSString *) = ^(NSString *name) {
        XCUIElement *target = [app descendantsMatchingType:XCUIElementTypeAny][name].firstMatch;
        XCTAssertTrue([target waitForExistenceWithTimeout:25]);
        [NSThread sleepForTimeInterval:0.45];
        XCTAssertTrue(target.hasFocus);
    };
    screen(@"shared-home");
    [remote pressButton:XCUIRemoteButtonSelect];
    XCTAssertTrue([[app descendantsMatchingType:XCUIElementTypeAny][@"stream-details"].firstMatch waitForExistenceWithTimeout:6]);
    [remote pressButton:XCUIRemoteButtonMenu];
    [remote pressButton:XCUIRemoteButtonLeft];
    for (int i = 0; i < 3; i++) [remote pressButton:XCUIRemoteButtonUp];
    [remote pressButton:XCUIRemoteButtonSelect];
    for (int i = 0; i < 3; i++) [remote pressButton:XCUIRemoteButtonDown];
    [remote pressButton:XCUIRemoteButtonSelect];
    XCTAssertTrue([[app descendantsMatchingType:XCUIElementTypeAny][@"settings"].firstMatch waitForExistenceWithTimeout:6]);
    [remote pressButton:XCUIRemoteButtonMenu];
    // The Libraries heading does not receive focus.
    for (int i = 0; i < 4; i++) [remote pressButton:XCUIRemoteButtonDown];
    [remote pressButton:XCUIRemoteButtonSelect];
    screen(@"shared-collection");
    [remote pressButton:XCUIRemoteButtonMenu];
    screen(@"shared-home");
}
@end
