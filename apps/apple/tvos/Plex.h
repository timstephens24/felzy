#import <Foundation/Foundation.h>

@interface FelzyProfileExchange : NSObject
+ (NSString *)request:(NSString *)wire interfaces:(NSString *)interfaces;
@end

@interface FelzyPlex : NSObject
+ (void)signIn:(NSString *)address user:(NSString *)user password:(NSString *)password;
+ (void)command:(NSString *)key;
+ (NSDictionary *)snapshot;
+ (void)progress:(double)seconds width:(NSInteger)width;
+ (void)tracks:(NSArray<NSString *> *)sound captions:(NSArray<NSString *> *)captions;
@end
