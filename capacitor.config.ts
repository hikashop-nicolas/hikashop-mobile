import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
	appId: 'com.hikashop.app',
	appName: 'HikaShop',
	webDir: 'dist',
	plugins: {
		LocalNotifications: {
			smallIcon: 'ic_stat_notify',
			iconColor: '#297EBA',
		},
	},
};

export default config;
