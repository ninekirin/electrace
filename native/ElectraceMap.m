// A native MapKit view inside the local Electron window. Only the main process loads this module.
#define NAPI_VERSION 8
#include <node_api.h>
#import <AppKit/AppKit.h>
#import <MapKit/MapKit.h>
#import <QuartzCore/QuartzCore.h>

@interface ETHop : MKPointAnnotation
@property NSInteger step;
@end
@implementation ETHop
@end

@interface ETMap : NSObject <MKMapViewDelegate>
@property (strong) MKMapView *view;
@property (copy) NSArray *points;
@property (copy) NSString *route;
@property NSInteger highlighted;
@property NSInteger clicked;
@property NSInteger renderState;
@property NSInteger frames;
@property NSInteger loaded;
@property NSInteger started;
@property NSInteger fitNumber;
@property (strong) MKMapSnapshotter *request;
@property (copy) NSDictionary *preview;
@property BOOL previewMode;
@property BOOL suspended;
@property BOOL dark;
@property NSInteger previewStatus;
@property NSInteger previewId;
@property BOOL updating;
@property BOOL hasMoved;
@property BOOL changingRegion;
@end

@implementation ETMap
- (instancetype)initWithParent:(NSView *)root rect:(NSRect)frame {
    if ((self = [super init])) {
        _view = [[MKMapView alloc] initWithFrame:frame];
        _view.delegate = self;
        _view.showsUserLocation = NO;
        _view.showsZoomControls = YES;
        _view.showsCompass = YES;
        _view.showsScale = YES;
        _view.showsBuildings = NO;
        _view.pitchEnabled = NO;
        _view.rotateEnabled = NO;
        _view.pointOfInterestFilter = MKPointOfInterestFilter.filterExcludingAllCategories;
        _view.wantsLayer = YES;
        _view.layer.cornerRadius = 9;
        _view.layer.masksToBounds = YES;
        [root addSubview:_view positioned:NSWindowAbove relativeTo:nil];
    }
    return self;
}
- (void)close {
    [self cancelPreview];
    self.view.delegate = nil;
    [self.view removeFromSuperview];
    self.view = nil;
}
- (void)mapViewDidFinishRenderingMap:(MKMapView *)mapView fullyRendered:(BOOL)complete {
    self.frames++;
    if (complete) self.renderState = 1;
}
- (void)mapViewWillStartLoadingMap:(MKMapView *)mapView { self.started++; }
- (void)mapViewDidFinishLoadingMap:(MKMapView *)mapView { self.loaded++; }
- (void)mapViewDidFailLoadingMap:(MKMapView *)mapView withError:(NSError *)error {
    if (error.code != NSURLErrorCancelled) self.renderState = -1;
}
- (void)mapView:(MKMapView *)mapView regionWillChangeAnimated:(BOOL)animated {
    if (!self.changingRegion && !self.updating) self.hasMoved = YES;
}
- (MKAnnotationView *)mapView:(MKMapView *)view viewForAnnotation:(id<MKAnnotation>)annotation {
    if (![annotation isKindOfClass:ETHop.class]) return nil;
    ETHop *pin = (ETHop *)annotation;
    MKMarkerAnnotationView *marker = (MKMarkerAnnotationView *)[view dequeueReusableAnnotationViewWithIdentifier:@"electrace"];
    if (!marker) marker = [[MKMarkerAnnotationView alloc] initWithAnnotation:pin reuseIdentifier:@"electrace"];
    marker.annotation = pin;
    marker.glyphText = pin.step == 0 ? @"●" : @(pin.step).stringValue;
    marker.animatesWhenAdded = NO;
    marker.canShowCallout = YES;
    marker.markerTintColor = pin.step > 0 && pin.step == self.highlighted ? NSColor.systemOrangeColor : [NSColor colorWithSRGBRed:0.015 green:0.49 blue:0.4 alpha:1];
    marker.displayPriority = pin.step > 0 && pin.step == self.highlighted ? MKFeatureDisplayPriorityRequired : MKFeatureDisplayPriorityDefaultHigh;
    return marker;
}
- (void)mapView:(MKMapView *)view didSelectAnnotationView:(MKAnnotationView *)annotationView {
    id annotation = annotationView.annotation;
    if (!self.updating && [annotation isKindOfClass:ETHop.class] && ((ETHop *)annotation).step != self.highlighted)
        self.clicked = ((ETHop *)annotation).step;
}
- (MKOverlayRenderer *)mapView:(MKMapView *)view rendererForOverlay:(id<MKOverlay>)overlay {
    if (![overlay isKindOfClass:MKPolyline.class]) return nil;
    MKPolyline *line = (MKPolyline *)overlay;
    MKPolylineRenderer *renderer = [[MKPolylineRenderer alloc] initWithPolyline:line];
    renderer.strokeColor = [NSColor colorWithSRGBRed:0.03 green:0.43 blue:0.95 alpha:0.94];
    renderer.lineWidth = 3.5;
    if ([line.title isEqualToString:@"gap"]) renderer.lineDashPattern = @[@6, @7];
    return renderer;
}
- (void)fit {
    const double world = MKMapSizeWorld.width;
    MKMapRect bounds = MKMapRectNull;
    double lastX = 0;
    for (NSDictionary *entry in self.points) {
        MKMapPoint p = MKMapPointForCoordinate(CLLocationCoordinate2DMake([entry[@"lat"] doubleValue], [entry[@"lon"] doubleValue]));
        if (!MKMapRectIsNull(bounds)) p.x += world * round((lastX - p.x) / world);
        lastX = p.x;
        bounds = MKMapRectUnion(bounds, MKMapRectMake(p.x, p.y, 1, 1));
    }
    // Great circles can reach much farther north or south than their endpoints.
    // Only extend latitude here. The x bounds above already account for wrapping.
    for (MKPolyline *line in self.view.overlays) {
        if (![line isKindOfClass:MKPolyline.class] || MKMapRectIsNull(bounds)) continue;
        MKMapRect lineBounds = line.boundingMapRect;
        if (MKMapRectIsNull(lineBounds)) continue;
        lineBounds.origin.x = bounds.origin.x;
        lineBounds.size.width = bounds.size.width;
        bounds = MKMapRectUnion(bounds, lineBounds);
    }
    self.changingRegion = YES;
    if (MKMapRectIsNull(bounds)) {
        [self.view setRegion:MKCoordinateRegionMake(CLLocationCoordinate2DMake(25, 10), MKCoordinateSpanMake(105, 345)) animated:NO];
    } else if (bounds.size.width < 1000 && bounds.size.height < 1000) {
        [self.view setRegion:MKCoordinateRegionMake(MKCoordinateForMapPoint(bounds.origin), MKCoordinateSpanMake(2.0, 2.0)) animated:NO];
    } else {
        [self.view setVisibleMapRect:bounds edgePadding:NSEdgeInsetsMake(55, 48, 38, 56) animated:NO];
    }
    self.changingRegion = NO;
    self.hasMoved = NO;
}
- (void)cancelPreview {
    MKMapSnapshotter *job = self.request;
    self.request = nil;
    [job cancel];
    self.preview = nil;
    self.previewStatus = 0;
    self.previewId++;
}
- (void)drawPreview {
    [self cancelPreview];
    NSInteger ticket = self.previewId;
    MKMapSnapshotOptions *opts = [MKMapSnapshotOptions new];
    NSSize size = self.view.bounds.size;
    CGFloat factor = MIN(1.0, 1440.0 / MAX(size.width, size.height));
    opts.size = NSMakeSize(ceil(size.width * factor), ceil(size.height * factor));
    opts.mapType = self.view.mapType;
    opts.appearance = self.view.appearance;
    opts.pointOfInterestFilter = MKPointOfInterestFilter.filterExcludingAllCategories;
    opts.mapRect = self.view.visibleMapRect;
    __weak ETMap *weak = self;
    // Coalesce frame changes and incoming trace updates. MapKit supplies both
    // the image and the projection, including wrapped routes near the dateline.
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 180 * NSEC_PER_MSEC), dispatch_get_main_queue(), ^{
        ETMap *owner = weak;
        if (!owner || owner.previewId != ticket) return;
        owner.request = [[MKMapSnapshotter alloc] initWithOptions:opts];
        [owner.request startWithCompletionHandler:^(MKMapSnapshot *shot, NSError *error) {
            ETMap *map = weak;
            if (!map || map.previewId != ticket) return;
            map.request = nil;
            map.previewStatus = -1;
            if (!shot || error) return;
            @autoreleasepool {
                NSSize size = shot.image.size;
                if (size.width < 1 || size.height < 1) return;
                NSBitmapImageRep *bitmap = [NSBitmapImageRep imageRepWithData:shot.image.TIFFRepresentation];
                NSData *data = [bitmap representationUsingType:NSBitmapImageFileTypeJPEG
                                                   properties:@{NSImageCompressionFactor:@0.91}];
                if (!data || data.length > 6 * 1024 * 1024) return;
                NSMutableArray *pins = [NSMutableArray array];
                NSPoint north = [shot pointForCoordinate:CLLocationCoordinate2DMake(10, 0)];
                NSPoint south = [shot pointForCoordinate:CLLocationCoordinate2DMake(-10, 0)];
                for (NSDictionary *entry in map.points) {
                    NSPoint p = [shot pointForCoordinate:CLLocationCoordinate2DMake(
                        [entry[@"lat"] doubleValue], [entry[@"lon"] doubleValue])];
                    if (!isfinite(p.x) || !isfinite(p.y)) continue;
                    CGFloat y = north.y > south.y ? size.height-p.y : p.y;
                    [pins addObject:@{@"x":@(p.x),@"y":@(y),@"hop":entry[@"hop"],
                                      @"primary":entry[@"primary"],@"title":entry[@"title"]}];
                }
                NSMutableArray *paths = [NSMutableArray array];
                for (MKPolyline *line in map.view.overlays) {
                    if (![line isKindOfClass:MKPolyline.class] || line.pointCount < 2) continue;
                    NSUInteger last = line.pointCount - 1;
                    NSUInteger steps = MIN(last, 64);
                    NSMutableArray *coords = [NSMutableArray array];
                    for (NSUInteger i=0; i<=steps; i++) {
                        MKMapPoint q = line.points[i * last / steps];
                        q.x -= floor(q.x/MKMapSizeWorld.width)*MKMapSizeWorld.width;
                        NSPoint p = [shot pointForCoordinate:MKCoordinateForMapPoint(q)];
                        if (!isfinite(p.x) || !isfinite(p.y)) continue;
                        CGFloat y = north.y > south.y ? size.height-p.y : p.y;
                        [coords addObject:@[@(p.x),@(y)]];
                    }
                    if (coords.count>1) [paths addObject:@{@"points":coords,@"gap":@([line.title isEqualToString:@"gap"])}];
                }
                map.preview = @{@"width":@(size.width),@"height":@(size.height),@"pins":pins,
                                @"paths":paths,@"jpeg":[data base64EncodedStringWithOptions:0]};
                map.previewStatus = 1;
            }
        }];
    });
}
- (void)update:(NSDictionary *)payload rect:(NSRect)rect {
    self.updating = YES;
    MKMapView *view = self.view;
    BOOL resized = !NSEqualSizes(view.frame.size, rect.size);
    view.frame = rect;
    self.suspended = NO;
    BOOL wantedPreview = [payload[@"preview"] boolValue];
    BOOL appearanceChanged = self.dark != [payload[@"dark"] boolValue];
    self.dark = [payload[@"dark"] boolValue];
    view.hidden = wantedPreview;
    view.appearance = [NSAppearance appearanceNamed:[payload[@"dark"] boolValue] ? NSAppearanceNameDarkAqua : NSAppearanceNameAqua];
    MKMapType style = [payload[@"hybrid"] boolValue] ? MKMapTypeHybrid : MKMapTypeStandard;
    BOOL styleChanged = view.mapType != style;
    if (styleChanged) {
        self.renderState = 0;
        self.frames = self.started = self.loaded = 0;
        view.mapType = style;
    }
    NSArray *points = payload[@"points"];
    BOOL changed = ![self.points isEqualToArray:points];
    BOOL newRoute = ![self.route isEqualToString:payload[@"route"]];
    BOOL refit = self.fitNumber != [payload[@"fit"] integerValue];
    BOOL selected = self.highlighted != [payload[@"selected"] integerValue];
    self.fitNumber = [payload[@"fit"] integerValue];
    self.highlighted = [payload[@"selected"] integerValue];
    self.route = payload[@"route"];
    if (changed || newRoute) {
        self.points = points;
        [view removeAnnotations:view.annotations];
        [view removeOverlays:view.overlays];
        ETHop *previous = nil;
        NSMutableArray *pins = [NSMutableArray array];
        for (NSDictionary *entry in points) {
            ETHop *pin = [[ETHop alloc] init];
            pin.step = [entry[@"hop"] integerValue];
            pin.coordinate = CLLocationCoordinate2DMake([entry[@"lat"] doubleValue], [entry[@"lon"] doubleValue]);
            pin.title = entry[@"title"];
            [pins addObject:pin];
            if (![entry[@"primary"] boolValue]) continue;
            if (previous && (previous.coordinate.latitude != pin.coordinate.latitude || previous.coordinate.longitude != pin.coordinate.longitude)) {
                CLLocationCoordinate2D coords[] = {previous.coordinate, pin.coordinate};
                MKGeodesicPolyline *line = [MKGeodesicPolyline polylineWithCoordinates:coords count:2];
                if (pin.step-previous.step > 1) line.title = @"gap";
                [view addOverlay:line];
            }
            previous = pin;
        }
        [view addAnnotations:pins];
    }
    if (newRoute || refit || ((changed || resized) && !self.hasMoved)) [self fit];
    if (selected || changed || newRoute) {
        ETHop *target = nil;
        for (ETHop *pin in view.annotations) {
            if (![pin isKindOfClass:ETHop.class]) continue;
            BOOL active = pin.step > 0 && pin.step == self.highlighted;
            MKMarkerAnnotationView *marker = (MKMarkerAnnotationView *)[view viewForAnnotation:pin];
            if ([marker isKindOfClass:MKMarkerAnnotationView.class]) {
                marker.markerTintColor = active ? NSColor.systemOrangeColor : [NSColor colorWithSRGBRed:0.015 green:0.49 blue:0.4 alpha:1];
                marker.displayPriority = active ? MKFeatureDisplayPriorityRequired : MKFeatureDisplayPriorityDefaultHigh;
            }
            if (active && !target) target = pin;
        }
        if (target) [view selectAnnotation:target animated:NO];
        else for (id<MKAnnotation> pin in view.selectedAnnotations) [view deselectAnnotation:pin animated:NO];
    }
    if (wantedPreview) {
        if (!self.previewMode || changed || newRoute || refit || resized || styleChanged || appearanceChanged)
            [self drawPreview];
    } else if (self.previewMode) {
        [self cancelPreview];
        if (self.renderState < 0) self.renderState = 0;
        [view setNeedsDisplay:YES];
    }
    self.previewMode = wantedPreview;
    self.updating = NO;
}
@end

static ETMap *active;
static napi_value result(napi_env env) {
    @autoreleasepool {
        NSDictionary *state = @{@"selected": @(active.clicked), @"rendered": @(active.renderState),
          @"onscreen": @((active.view.window.occlusionState & NSWindowOcclusionStateVisible) != 0),
          @"frames": @(active.frames), @"loaded": @(active.loaded), @"started": @(active.started),
          @"points": @(active.view.annotations.count), @"lines": @(active.view.overlays.count),
          @"previewStatus": @(active.previewStatus), @"previewId": @(active.previewId),
          @"visible": @(active.view && !active.suspended && active.view.window != nil)};
        if (active.preview) {
            NSMutableDictionary *message = [state mutableCopy];
            message[@"preview"] = active.preview;
            active.preview = nil;
            state = message;
        }
        active.clicked = 0;
        NSData *data = [NSJSONSerialization dataWithJSONObject:state options:0 error:nil];
        napi_value value;
        napi_create_string_utf8(env, data.bytes, data.length, &value);
        return value;
    }
}
static napi_value readState(napi_env env, napi_callback_info info) { return result(env); }
static napi_value updateMap(napi_env env, napi_callback_info info) {
    @autoreleasepool {
        size_t argc = 2;
        napi_value argv[2];
        napi_get_cb_info(env,info,&argc,argv,NULL,NULL);
        void *raw = NULL, *json = NULL;
        size_t size = 0, length = 0;
        if (!NSThread.isMainThread || argc != 2 || napi_get_buffer_info(env,argv[0],&raw,&size)!=napi_ok ||
            size != sizeof(void *) || napi_get_buffer_info(env,argv[1],&json,&length)!=napi_ok || length>200000) {
            napi_throw_error(env,NULL,"Invalid native map arguments");
            return NULL;
        }
        @try {
            NSView *native = (__bridge NSView *)(*(void **)raw);
            NSView *root = native.window.contentView;
            NSDictionary *payload = [NSJSONSerialization JSONObjectWithData:[NSData dataWithBytes:json length:length] options:0 error:nil];
            if (!root || ![payload isKindOfClass:NSDictionary.class]) {
                napi_throw_error(env,NULL,"Map window unavailable");
                return NULL;
            }
            if ([payload[@"hide"] boolValue]) { active.view.hidden = YES; active.suspended = YES; }
            else if ([payload[@"close"] boolValue]) { [active close]; active = nil; }
            else {
                double w = [payload[@"width"] doubleValue], h = [payload[@"height"] doubleValue];
                double y = [payload[@"y"] doubleValue];
                if (!root.isFlipped) y = root.bounds.size.height-y-h;
                NSRect rect=NSMakeRect([payload[@"x"] doubleValue],y,w,h);
                if ([payload[@"preview"] boolValue])
                    rect=NSMakeRect(0,0, MIN(rect.size.width,4096), MIN(rect.size.height,4096));
                else rect=NSIntersectionRect(rect,root.bounds);
                if (rect.size.width<80 || rect.size.height<75) { active.view.hidden=YES; active.suspended=YES; }
                else {
                    if (active && active.view.superview != root) { [active close]; active = nil; }
                    if (!active) active=[[ETMap alloc] initWithParent:root rect:rect];
                    [active update:payload rect:rect];
                }
            }
            return result(env);
        } @catch(NSException *exception) {
            [active close]; active=nil;
            napi_throw_error(env,NULL,"Apple Maps could not be displayed");
            return NULL;
        }
    }
}
static napi_value init(napi_env env, napi_value exports) {
    napi_property_descriptor methods[]={
        {"update",NULL,updateMap,NULL,NULL,NULL,napi_default,NULL},
        {"state",NULL,readState,NULL,NULL,NULL,napi_default,NULL}
    };
    napi_define_properties(env,exports,2,methods);
    return exports;
}
NAPI_MODULE(electrace_maps, init)
