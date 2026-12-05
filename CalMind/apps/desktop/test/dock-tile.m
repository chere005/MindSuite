#import <AppKit/AppKit.h>
#import <objc/runtime.h>

// Run the packaged principal class in a separate process that owns no windows.
// The clock and tile stand-ins leave the actual clock, app and Dock untouched.
@interface TestDockTile : NSObject
@property (strong) NSView *contentView;
@property (readonly) NSSize size;
@property NSInteger displayCount;
@end

@implementation TestDockTile
- (NSSize)size { return NSMakeSize(128, 128); }
- (void)display { self.displayCount++; }
@end

@protocol DateView <NSObject>
- (BOOL)setWeekday:(NSString *)weekday day:(NSString *)day;
@end

static NSTimeInterval instant = 1796450399; // One second before Dec 5, 2026 in Chicago.
static NSString *timeZoneName = @"America/Chicago";

static NSDate *testDate(__unused id receiver, __unused SEL selector) {
    return [NSDate dateWithTimeIntervalSince1970:instant];
}

static NSTimeZone *testTimeZone(__unused id receiver, __unused SEL selector) {
    return [NSTimeZone timeZoneWithName:timeZoneName];
}

static void require(BOOL condition, NSString *message) {
    if (condition) return;
    fprintf(stderr, "CalMind Dock tile: %s\n", message.UTF8String);
    exit(1);
}

static NSData *snapshot(NSView *view, NSInteger size) {
    NSRect originalFrame = view.frame;
    view.frame = NSMakeRect(0, 0, size, size);
    NSBitmapImageRep *bitmap = [[NSBitmapImageRep alloc] initWithBitmapDataPlanes:NULL
        pixelsWide:size pixelsHigh:size bitsPerSample:8 samplesPerPixel:4 hasAlpha:YES
        isPlanar:NO colorSpaceName:NSDeviceRGBColorSpace bytesPerRow:0 bitsPerPixel:0];
    NSGraphicsContext *context = [NSGraphicsContext graphicsContextWithBitmapImageRep:bitmap];
    require(context != nil, @"Could not create the offscreen context.");
    [view displayRectIgnoringOpacity:view.bounds inContext:context];
    view.frame = originalFrame;
    NSData *png = [bitmap representationUsingType:NSBitmapImageFileTypePNG properties:@{}];
    require(png.length > 0, @"Could not encode the offscreen render.");
    return png;
}

static NSData *drawDate(Class viewClass, NSString *weekday, NSString *day, NSInteger size) {
    NSView<DateView> *view = [[viewClass alloc] initWithFrame:NSMakeRect(0, 0, size, size)];
    [view setWeekday:weekday day:day];
    return snapshot(view, size);
}

static void saveDateRenders(NSURL *directory, Class viewClass, NSString *weekday, NSString *day) {
    for (NSNumber *dimension in @[@32, @48]) {
        NSInteger size = dimension.integerValue;
        NSString *name = [NSString stringWithFormat:@"%@-%@-%ld.png", weekday, day, (long)size];
        NSURL *url = [directory URLByAppendingPathComponent:name];
        NSError *error = nil;
        BOOL written = [drawDate(viewClass, weekday, day, size) writeToURL:url options:0 error:&error];
        require(written, error.localizedDescription);
    }
}

int main(int argc, const char *argv[]) {
    @autoreleasepool {
        require(argc == 2 || argc == 3, @"Usage: dock-tile <plugin bundle> [PNG output directory]");
        NSBundle *bundle = [NSBundle bundleWithPath:[NSString stringWithUTF8String:argv[1]]];
        Class principal = bundle.principalClass;
        require([principal conformsToProtocol:@protocol(NSDockTilePlugIn)], @"The packaged dock tile plug-in did not load.");
        id<NSDockTilePlugIn> plugin = [[principal alloc] init];

        Method dateMethod = class_getClassMethod(NSDate.class, @selector(date));
        IMP originalDate = method_setImplementation(dateMethod, (IMP)testDate);
        Method zoneMethod = class_getClassMethod(NSTimeZone.class, @selector(localTimeZone));
        IMP originalZone = method_setImplementation(zoneMethod, (IMP)testTimeZone);

        TestDockTile *tile = [[TestDockTile alloc] init];
        [plugin setDockTile:(NSDockTile *)tile];
        require(tile.contentView != nil && tile.displayCount > 0, @"Attaching did not display the dated tile.");
        Class viewClass = tile.contentView.class;
        NSData *friday = drawDate(viewClass, @"FRI", @"4", 48);
        NSData *saturday = drawDate(viewClass, @"SAT", @"5", 48);
        require(![friday isEqualToData:saturday], @"The drawn date is missing.");
        require([snapshot(tile.contentView, 48) isEqualToData:friday], @"The attached tile did not show Friday 4.");

        instant++;
        NSInteger displays = tile.displayCount;
        [NSNotificationCenter.defaultCenter postNotificationName:NSCalendarDayChangedNotification object:nil];
        require(tile.displayCount > displays, @"The plug-in did not redraw at midnight.");
        require([snapshot(tile.contentView, 48) isEqualToData:saturday], @"The tile did not change to Saturday 5.");
        displays = tile.displayCount;
        [NSNotificationCenter.defaultCenter postNotificationName:NSSystemClockDidChangeNotification object:nil];
        require(tile.displayCount == displays, @"The tile redrew when the date stayed the same.");

        timeZoneName = @"America/Los_Angeles";
        displays = tile.displayCount;
        [NSNotificationCenter.defaultCenter postNotificationName:NSSystemTimeZoneDidChangeNotification object:nil];
        require(tile.displayCount > displays, @"The plug-in did not redraw after a time zone change.");
        require([snapshot(tile.contentView, 48) isEqualToData:friday], @"The tile did not use the changed local date.");

        [plugin setDockTile:nil];
        displays = tile.displayCount;
        instant += 86400;
        [NSNotificationCenter.defaultCenter postNotificationName:NSCalendarDayChangedNotification object:nil];
        require(tile.displayCount == displays, @"The detached tile kept redrawing.");
        method_setImplementation(dateMethod, originalDate);
        method_setImplementation(zoneMethod, originalZone);

        if (argc == 3) {
            NSURL *directory = [NSURL fileURLWithPath:[NSString stringWithUTF8String:argv[2]] isDirectory:YES];
            NSError *error = nil;
            BOOL created = [NSFileManager.defaultManager createDirectoryAtURL:directory
                withIntermediateDirectories:YES attributes:nil error:&error];
            require(created, error.localizedDescription);
            saveDateRenders(directory, viewClass, @"FRI", @"4");
            saveDateRenders(directory, viewClass, @"WED", @"30");
        }
        puts("Packaged CalMind Dock tile drew and refreshed the local date without running CalMind.");
    }
    return 0;
}
