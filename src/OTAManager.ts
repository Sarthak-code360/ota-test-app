import BleConnectionManager from './BleConnectionManager';
import { BLE_UUIDS } from './types';

interface FirmwareMetadata {
    version: string;
    size: number;
    sha256: string;
    signature?: string;
}

class OTAManager {
    private notificationListener: any = null;
    private otaStatus: string = 'idle';
    private isAborted: boolean = false;

    constructor() {
        this.notificationListener = BleConnectionManager.onNotification(
            ({ value, characteristic }) => {
                if (characteristic === BLE_UUIDS.OTA_STATUS_CHAR) {
                    this.handleOtaStatus(value);
                }
            }
        );
    }

    private handleOtaStatus(data: number[]) {
        const status = String.fromCharCode(...data);
        console.log('[OTA] 📥 Device status:', status);
        this.otaStatus = status;
    }

    private base64ToBytes(base64: string): Uint8Array {
        if (!base64) return new Uint8Array(0);

        const binaryString = atob(base64);
        const bytes = new Uint8Array(binaryString.length);
        for (let i = 0; i < binaryString.length; i++) {
            bytes[i] = binaryString.charCodeAt(i);
        }
        return bytes;
    }

    private bytesToHex(bytes: Uint8Array): string {
        return Array.from(bytes)
            .map(b => b.toString(16).padStart(2, '0'))
            .join('');
    }

    async abortUpdate(): Promise<void> {
        console.log('[OTA] User requested abort');
        this.isAborted = true;

        try {
            await BleConnectionManager.write(
                BLE_UUIDS.OTA_SERVICE,
                BLE_UUIDS.OTA_DATA,
                Array.from(new TextEncoder().encode('ABORT'))
            );
            console.log('[OTA] ✓ ABORT sent');
        } catch (error) {
            console.warn('[OTA] Failed to send ABORT:', error);
        }
    }

    async sendFirmwareToDevice(
        firmwareData: Uint8Array,
        metadata: FirmwareMetadata,
        onProgress?: (bytesSent: number, totalBytes: number) => void
    ): Promise<void> {
        this.isAborted = false;

        const debugInfo = BleConnectionManager.getDebugInfo();
        const CHUNK_SIZE = debugInfo.maxWriteSize;

        console.log('\n========================================');
        console.log('🚀 OTA SIGNATURE TEST');
        console.log('========================================');

        try {
            // STEP 1: OPEN
            console.log('\n📤 Step 1: Sending OPEN...');
            await BleConnectionManager.write(
                BLE_UUIDS.OTA_SERVICE,
                BLE_UUIDS.OTA_DATA,
                Array.from(new TextEncoder().encode('OPEN'))
            );
            await this.delay(500);

            if (this.isAborted) throw new Error('Aborted by user');

            // STEP 2: METADATA with BASE64 signature (NOT binary)
            console.log('\n📤 Step 2: Preparing metadata...');

            const signatureBase64 = metadata.signature || '';
            console.log(`\n[DEBUG] Signature (base64): ${signatureBase64}`);
            console.log(`[DEBUG] Signature base64 length: ${signatureBase64.length} chars`);

            const signatureBinary = this.base64ToBytes(signatureBase64);
            console.log(`[DEBUG] Signature (binary) length: ${signatureBinary.length} bytes`);
            console.log(`[DEBUG] Signature (hex): ${this.bytesToHex(signatureBinary)}`);

            if (signatureBinary.length !== 64) {
                throw new Error(`Invalid signature length: ${signatureBinary.length}, expected 64 bytes`);
            }

            const R = signatureBinary.slice(0, 32);
            const S = signatureBinary.slice(32, 64);
            console.log(`\n[DEBUG] R (32 bytes): ${this.bytesToHex(R)}`);
            console.log(`[DEBUG] S (32 bytes): ${this.bytesToHex(S)}`);

            // Build metadata JSON 
            const metadataObj = {
                version: metadata.version,
                size: metadata.size,
                sha256: metadata.sha256,
                signature: signatureBase64
            };

            console.log(`\n[DEBUG] Metadata object:`, {
                version: metadataObj.version,
                size: metadataObj.size,
                sha256: metadataObj.sha256,
                signatureLength: metadataObj.signature.length
            });

            const metadataJson = JSON.stringify(metadataObj);
            const metadataBytes = new TextEncoder().encode(metadataJson);

            console.log(`\n[DEBUG] Metadata JSON: ${metadataJson}`);
            console.log(`[DEBUG] Metadata bytes length: ${metadataBytes.length} bytes`);

            // Send metadata in chunks
            let chunkNum = 0;
            for (let offset = 0; offset < metadataBytes.length; offset += CHUNK_SIZE) {
                if (this.isAborted) throw new Error('Aborted by user');

                const chunk = metadataBytes.slice(offset, offset + CHUNK_SIZE);
                chunkNum++;

                console.log(`\n[DEBUG] Sending metadata chunk ${chunkNum}: ${chunk.length} bytes`);

                await BleConnectionManager.write(
                    BLE_UUIDS.OTA_SERVICE,
                    BLE_UUIDS.OTA_DATA,
                    Array.from(chunk)
                );
                await this.delay(100);
            }

            console.log('\n✓ Metadata sent successfully');
            await this.delay(1000);

            if (this.isAborted) throw new Error('Aborted by user');

            // SKIP STEP 3 (Firmware data) for testing
            console.log(`\n📤 Step 3: Sending firmware (${Math.ceil(firmwareData.length / CHUNK_SIZE)} chunks)...`);

            const startTime = Date.now();
            let sent = 0;

            for (let offset = 0; offset < firmwareData.length; offset += CHUNK_SIZE) {
                if (this.isAborted) throw new Error('Aborted by user');

                const chunk = firmwareData.slice(offset, offset + CHUNK_SIZE);

                await BleConnectionManager.write(
                    BLE_UUIDS.OTA_SERVICE,
                    BLE_UUIDS.OTA_DATA,
                    Array.from(chunk)
                );

                sent += chunk.length;

                if (onProgress) {
                    
                    onProgress(sent, firmwareData.length);
                }

                const chunkNumber = Math.floor(offset / CHUNK_SIZE) + 1;
                const logInterval = CHUNK_SIZE >= 100 ? 50 : 200;

                if (chunkNumber % logInterval === 0) {
                    const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
                    const speed = (sent / 1024 / parseFloat(elapsed)).toFixed(1);
                    console.log(`📊 ${sent}/${firmwareData.length} bytes (${((sent / firmwareData.length) * 100).toFixed(1)}%) - ${speed} KB/s`);
                }

                const delay = CHUNK_SIZE >= 100 ? 100 : 150;
                await this.delay(delay);
            }

            const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
            const avgSpeed = (firmwareData.length / 1024 / parseFloat(elapsed)).toFixed(1);
            console.log(`\n✅ All data sent: ${sent} bytes in ${elapsed}s (${avgSpeed} KB/s)`);

            if (this.isAborted) throw new Error('Aborted by user');

            // STEP 4: DONE
            console.log('\n📤 Step 4: Sending DONE...');
            await BleConnectionManager.write(
                BLE_UUIDS.OTA_SERVICE,
                BLE_UUIDS.OTA_DATA,
                Array.from(new TextEncoder().encode('DONE'))
            );
            console.log('✓ DONE sent');

            console.log('\n========================================');
            console.log('✅ SIGNATURE TEST COMPLETE');
            console.log('Check device logs for verification result');
            console.log('========================================\n');

        } catch (error) {
            console.error('\n❌ OTA FAILED:', error);

            if (!this.isAborted) {
                try {
                    await BleConnectionManager.write(
                        BLE_UUIDS.OTA_SERVICE,
                        BLE_UUIDS.OTA_DATA,
                        Array.from(new TextEncoder().encode('ABORT'))
                    );
                } catch (e) {
                    console.warn('Failed to send ABORT');
                }
            }

            throw error;
        }
    }

    private delay(ms: number): Promise<void> {
        return new Promise(resolve => setTimeout(resolve, ms));
    }

    getStatus(): string {
        return this.otaStatus;
    }

    cleanup() {
        if (this.notificationListener) {
            this.notificationListener.remove();
        }
    }
}

const otaManager = new OTAManager();
export default otaManager;