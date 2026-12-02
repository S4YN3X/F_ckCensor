#import <Cocoa/Cocoa.h>

void fkcReopen(void); // menubar_darwin.go


// Значок в строке меню создаёт systray и держит в своём делегате (поле statusItem),
// своего способа спрятать его у библиотеки нет — берём поле через KVC.
void fkcSetStatusItemVisible(int visible) {
	dispatch_async(dispatch_get_main_queue(), ^{
		id d = [NSApp delegate];
		if (d == nil) return;
		@try {
			NSStatusItem *item = [d valueForKey:@"statusItem"];
			if ([item isKindOfClass:[NSStatusItem class]]) item.visible = visible != 0;
		} @catch (NSException *e) {}
	});
}

@interface FkcReopenHandler : NSObject
@end

@implementation FkcReopenHandler
- (void)handle:(NSAppleEventDescriptor *)event reply:(NSAppleEventDescriptor *)reply {
	fkcReopen();
}
@end

// Повторный запуск уже открытого приложения (Finder, Launchpad, Spotlight) macOS не запускает
// вторым процессом, а шлёт работающему событие «reopen» — по нему показываем окно.
// Без этого при скрытом значке окно было бы не открыть.
void fkcInstallReopenHandler(void) {
	static FkcReopenHandler *handler;
	dispatch_async(dispatch_get_main_queue(), ^{
		handler = [FkcReopenHandler new];
		[[NSAppleEventManager sharedAppleEventManager] setEventHandler:handler
			andSelector:@selector(handle:reply:)
			forEventClass:kCoreEventClass
			andEventID:kAEReopenApplication];
	});
}
