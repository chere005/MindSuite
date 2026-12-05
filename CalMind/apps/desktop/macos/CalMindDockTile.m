#import <AppKit/AppKit.h>
#import <CoreText/CoreText.h>

// Match the Mint numeral artwork in dock-icon.cjs, which also works when the extension is disabled.
static NSColor *Color(unsigned int rgb) {
    return [NSColor colorWithSRGBRed:((rgb >> 16) & 0xff) / 255.0
                               green:((rgb >> 8) & 0xff) / 255.0
                                blue:(rgb & 0xff) / 255.0 alpha:1];
}

static NSBezierPath *IconEdge(void) {
    NSBezierPath *edge = [NSBezierPath bezierPath];
    [edge moveToPoint:NSMakePoint(50, 6)];
    [edge curveToPoint:NSMakePoint(87, 14) controlPoint1:NSMakePoint(70, 6) controlPoint2:NSMakePoint(80, 6)];
    [edge curveToPoint:NSMakePoint(93, 49) controlPoint1:NSMakePoint(93, 21) controlPoint2:NSMakePoint(93, 32)];
    [edge curveToPoint:NSMakePoint(86, 86) controlPoint1:NSMakePoint(93, 67) controlPoint2:NSMakePoint(93, 78)];
    [edge curveToPoint:NSMakePoint(50, 92) controlPoint1:NSMakePoint(79, 92) controlPoint2:NSMakePoint(67, 92)];
    [edge curveToPoint:NSMakePoint(14, 86) controlPoint1:NSMakePoint(33, 92) controlPoint2:NSMakePoint(21, 92)];
    [edge curveToPoint:NSMakePoint(7, 49) controlPoint1:NSMakePoint(7, 78) controlPoint2:NSMakePoint(7, 67)];
    [edge curveToPoint:NSMakePoint(13, 14) controlPoint1:NSMakePoint(7, 32) controlPoint2:NSMakePoint(7, 21)];
    [edge curveToPoint:NSMakePoint(50, 6) controlPoint1:NSMakePoint(20, 6) controlPoint2:NSMakePoint(30, 6)];
    [edge closePath];
    return edge;
}

static void DrawGradient(NSArray<NSColor *> *colors, CGFloat endX) {
    NSGradient *gradient = [[NSGradient alloc] initWithColors:colors];
    [gradient drawFromPoint:NSMakePoint(0, 6) toPoint:NSMakePoint(endX, 92)
                    options:NSGradientDrawsBeforeStartingLocation | NSGradientDrawsAfterEndingLocation];
}

static void DrawCentered(CGContextRef context, NSString *text, NSFont *font, NSColor *color,
                         CGFloat centerY, CGFloat maxWidth, CGFloat widthScale) {
    NSAttributedString *attributed = [[NSAttributedString alloc] initWithString:text
            attributes:@{NSFontAttributeName: font, NSForegroundColorAttributeName: color}];
    CTLineRef line = CTLineCreateWithAttributedString((__bridge CFAttributedStringRef)attributed);
    CGRect ink = CTLineGetBoundsWithOptions(line, kCTLineBoundsUseGlyphPathBounds);

    CGContextSaveGState(context);
    CGContextTranslateCTM(context, 50, centerY);
    // Fit two digits without making them shorter. Core Text draws upward in the flipped view.
    CGContextScaleCTM(context, MIN(widthScale, maxWidth / CGRectGetWidth(ink)), -1);
    CGContextSetTextMatrix(context, CGAffineTransformIdentity);
    CGContextSetTextPosition(context, -CGRectGetMidX(ink), -CGRectGetMidY(ink));
    CTLineDraw(line, context);
    CGContextRestoreGState(context);
    CFRelease(line);
}

@interface CalMindDockTileView : NSView
- (BOOL)setWeekday:(NSString *)weekday day:(NSString *)day;
@end

@implementation CalMindDockTileView {
    NSString *_weekday;
    NSString *_day;
}

- (BOOL)isFlipped { return YES; }

- (BOOL)setWeekday:(NSString *)weekday day:(NSString *)day {
    if ([_weekday isEqualToString:weekday] && [_day isEqualToString:day]) return NO;
    _weekday = weekday;
    _day = day;
    self.needsDisplay = YES;
    return YES;
}

- (void)drawRect:(NSRect)dirtyRect {
    CGContextRef context = NSGraphicsContext.currentContext.CGContext;
    CGContextSaveGState(context);
    CGContextScaleCTM(context, NSWidth(self.bounds) / 100, NSHeight(self.bounds) / 100);

    NSBezierPath *edge = IconEdge();
    CGContextSaveGState(context);
    [edge addClip];
    DrawGradient(@[Color(0x67786f), Color(0x334239), Color(0x111b16)], 0);
    CGContextRestoreGState(context);

    NSAffineTransform *inset = [NSAffineTransform transform];
    [inset translateXBy:50 yBy:49];
    [inset scaleBy:0.983];
    [inset translateXBy:-50 yBy:-49];
    [edge transformUsingAffineTransform:inset];
    [edge addClip];
    DrawGradient(@[Color(0x2d3b34), Color(0x1d2922), Color(0x121d17)], 35);
    if (_weekday) {
        DrawCentered(context, _weekday, [NSFont systemFontOfSize:22 weight:NSFontWeightBold], Color(0xeffcf6), 19.5, 56, 0.95);
        DrawCentered(context, _day, [NSFont systemFontOfSize:73 weight:NSFontWeightHeavy], Color(0x75efb8), 57.25, 74, 0.88);
    }
    CGContextRestoreGState(context);
}
@end

@interface CalMindDockTile : NSObject <NSDockTilePlugIn>
@end

@implementation CalMindDockTile {
    __weak NSDockTile *_tile;
    CalMindDockTileView *_view;
    NSTimer *_midnight;
}

- (void)setDockTile:(NSDockTile *)dockTile {
    NSNotificationCenter *changes = NSNotificationCenter.defaultCenter;
    NSNotificationCenter *workspace = NSWorkspace.sharedWorkspace.notificationCenter;
    [changes removeObserver:self];
    [workspace removeObserver:self];
    [_midnight invalidate];
    _midnight = nil;
    _tile = dockTile;
    _view = nil;
    if (!dockTile) return;

    NSSize size = dockTile.size;
    _view = [[CalMindDockTileView alloc] initWithFrame:NSMakeRect(0, 0, size.width, size.height)];
    dockTile.contentView = _view;
    for (NSNotificationName name in @[NSCalendarDayChangedNotification, NSSystemClockDidChangeNotification,
                                     NSSystemTimeZoneDidChangeNotification]) {
        [changes addObserver:self selector:@selector(dateMayHaveChanged:) name:name object:nil];
    }
    [workspace addObserver:self selector:@selector(dateMayHaveChanged:) name:NSWorkspaceDidWakeNotification object:nil];
    [self refreshDate];
}

- (void)dateMayHaveChanged:(NSNotification *)notification {
    if (NSThread.isMainThread) {
        [self refreshDate];
    } else {
        dispatch_async(dispatch_get_main_queue(), ^{ [self refreshDate]; });
    }
}

- (void)refreshDate {
    NSDockTile *tile = _tile;
    if (!tile) return;

    NSDate *now = [NSDate date];
    NSCalendar *calendar = [[NSCalendar alloc] initWithCalendarIdentifier:NSCalendarIdentifierGregorian];
    calendar.timeZone = NSTimeZone.localTimeZone;
    NSDateComponents *date = [calendar components:NSCalendarUnitWeekday | NSCalendarUnitDay fromDate:now];
    NSArray<NSString *> *weekdays = @[@"SUN", @"MON", @"TUE", @"WED", @"THU", @"FRI", @"SAT"];
    NSString *day = [NSString stringWithFormat:@"%ld", (long)date.day];
    if ([_view setWeekday:weekdays[date.weekday - 1] day:day]) [tile display];

    // The calendar interval handles short and long days and zones whose day starts after midnight.
    [_midnight invalidate];
    NSDate *dayStart;
    NSTimeInterval dayLength;
    if (![calendar rangeOfUnit:NSCalendarUnitDay startDate:&dayStart interval:&dayLength forDate:now]) return;
    NSDate *nextDay = [dayStart dateByAddingTimeInterval:dayLength];
    __weak CalMindDockTile *weakSelf = self;
    _midnight = [[NSTimer alloc] initWithFireDate:nextDay interval:0 repeats:NO block:^(__unused NSTimer *timer) {
        [weakSelf refreshDate];
    }];
    [NSRunLoop.mainRunLoop addTimer:_midnight forMode:NSRunLoopCommonModes];
}
@end
