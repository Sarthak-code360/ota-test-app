import { BleManager, Device } from 'react-native-ble-plx';
import { PermissionsAndroid, Platform } from 'react-native';

class BleConnectionManager {
    private manager: BleManager;
    private device: Device | null = null;
    private maxWriteSize: number = 20;
    private notificationCallbacks: Map<string, (data: { value: number[], characteristic: string }) => void> = new Map();

    constructor() {
        this.manager = new BleManager();
    }

    async requestPermissions(): Promise<boolean> {
        if (Platform.OS === 'android') {
            if (Platform.Version >= 31) {
                const granted = await PermissionsAndroid.requestMultiple([
                    PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN,
                    PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT,
                    PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION,
                ]);
                return Object.values(granted).every(status => status === 'granted');
            } else {
                const granted = await PermissionsAndroid.request(
                    PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION
                );
                return granted === 'granted';
            }
        }
        return true;
    }

    async scanForDevices(onDeviceFound: (device: Device) => void, durationMs: number = 5000): Promise<void> {
        const hasPermission = await this.requestPermissions();
        if (!hasPermission) throw new Error('Bluetooth permissions not granted');

        console.log('[BLE] Starting scan...');

        this.manager.startDeviceScan(null, null, (error, device) => {
            if (error) {
                console.error('[BLE] Scan error:', error);
                return;
            }
            if (device && device.name) {
                onDeviceFound(device);
            }
        });

        setTimeout(() => {
            this.manager.stopDeviceScan();
            console.log('[BLE] Scan stopped');
        }, durationMs);
    }

    async connect(deviceId: string): Promise<void> {
        console.log(`[BLE] Connecting to ${deviceId}...`);

        this.device = await this.manager.connectToDevice(deviceId);
        await this.device.discoverAllServicesAndCharacteristics();

        console.log('[BLE] ✓ Connected');

        // Request MTU
        try {
            const device = await this.device.requestMTU(512);
            const mtu = device.mtu || 23; // ble-plx returns device object, extract mtu
            const rawWriteSize = mtu - 3;
            this.maxWriteSize = Math.min(rawWriteSize, 244);
            console.log(`[BLE] ✓ MTU: ${mtu} (write: ${this.maxWriteSize} bytes)`);

            if (rawWriteSize > 244) {
                console.log(`[BLE] ⚠️ Capped write size from ${rawWriteSize} to 244 for stability`);
            }
        } catch (error) {
            console.warn('[BLE] MTU negotiation failed, using 20 bytes');
            this.maxWriteSize = 20;
        }

        // Safety check
        if (isNaN(this.maxWriteSize) || this.maxWriteSize <= 0) {
            console.warn('[BLE] Invalid MTU, forcing to 20 bytes');
            this.maxWriteSize = 20;
        }
    }

    async disconnect(): Promise<void> {
        if (this.device) {
            await this.device.cancelConnection();
            this.device = null;
            console.log('[BLE] Disconnected');
        }
    }

    async write(serviceUUID: string, characteristicUUID: string, data: number[]): Promise<void> {
        if (!this.device) throw new Error('Device not connected');

        const base64Data = this.arrayToBase64(data);

        await this.device.writeCharacteristicWithoutResponseForService(
            serviceUUID,
            characteristicUUID,
            base64Data
        );
    }

    onNotification(callback: (data: { value: number[], characteristic: string }) => void): { remove: () => void } {
        const id = Date.now().toString();
        this.notificationCallbacks.set(id, callback);

        return {
            remove: () => this.notificationCallbacks.delete(id)
        };
    }

    async enableNotifications(serviceUUID: string, characteristicUUID: string): Promise<void> {
        if (!this.device) throw new Error('Device not connected');

        await this.device.monitorCharacteristicForService(
            serviceUUID,
            characteristicUUID,
            (error, characteristic) => {
                if (error) {
                    console.error('[BLE] Notification error:', error);
                    return;
                }

                if (characteristic?.value) {
                    const data = this.base64ToArray(characteristic.value);
                    this.notificationCallbacks.forEach(callback => {
                        callback({ value: data, characteristic: characteristicUUID });
                    });
                }
            }
        );

        console.log(`[BLE] ✓ Notifications enabled`);
    }

    async checkConnection(): Promise<boolean> {
        return this.device !== null;
    }

    getDebugInfo() {
        return {
            isConnected: this.device !== null,
            maxWriteSize: this.maxWriteSize,
            deviceId: this.device?.id || null,
        };
    }

    private arrayToBase64(data: number[]): string {
        const uint8Array = new Uint8Array(data);
        let binary = '';
        for (let i = 0; i < uint8Array.length; i++) {
            binary += String.fromCharCode(uint8Array[i]);
        }
        return btoa(binary);
    }

    private base64ToArray(base64: string): number[] {
        const binary = atob(base64);
        const array = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) {
            array[i] = binary.charCodeAt(i);
        }
        return Array.from(array);
    }

    cleanup() {
        this.manager.destroy();
    }
}

const bleConnectionManager = new BleConnectionManager();
export default bleConnectionManager;