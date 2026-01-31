import * as FileSystem from 'expo-file-system/legacy';
import { FirmwareMetadata } from './types';

const FIRMWARE_API = 'https://api.mazoutelectric.com/api/firmware/latest';

export class FirmwareService {
    static async checkForUpdates(): Promise<FirmwareMetadata> {
        console.log('[Firmware] Checking for updates...');
        const response = await fetch(FIRMWARE_API);

        if (!response.ok) {
            throw new Error(`Server returned ${response.status}`);
        }

        const metadata: FirmwareMetadata = await response.json();
        console.log(`[Firmware] Update available: v${metadata.version} (${(metadata.size / 1024 / 1024).toFixed(2)} MB)`);

        return metadata;
    }

    static async downloadFirmware(
        metadata: FirmwareMetadata,
        onProgress?: (progress: number) => void
    ): Promise<string> {
        const fileName = `firmware-${metadata.version}.bin`;
        const localPath = `${FileSystem.documentDirectory}${fileName}`;

        console.log(`[Firmware] Downloading to: ${localPath}`);

        // Check if already downloaded
        const fileInfo = await FileSystem.getInfoAsync(localPath);
        if (fileInfo.exists && fileInfo.size === metadata.size) {
            console.log('[Firmware] Already downloaded');
            if (onProgress) onProgress(100);
            return localPath;
        }

        // Download with progress
        const downloadResumable = FileSystem.createDownloadResumable(
            metadata.url,
            localPath,
            {},
            (downloadProgress) => {
                const percent = (downloadProgress.totalBytesWritten / downloadProgress.totalBytesExpectedToWrite) * 100;
                if (onProgress) onProgress(percent);
            }
        );

        const result = await downloadResumable.downloadAsync();

        if (!result) {
            throw new Error('Download failed');
        }

        // Verify size
        const finalFileInfo = await FileSystem.getInfoAsync(result.uri);
        if (!finalFileInfo.exists || finalFileInfo.size !== metadata.size) {
            throw new Error('Size mismatch after download');
        }

        console.log(`[Firmware] Download complete: ${(finalFileInfo.size / 1024 / 1024).toFixed(2)} MB`);

        return result.uri;
    }

    static async loadFirmwareBytes(filePath: string): Promise<Uint8Array> {
        console.log('[Firmware] Loading firmware file...');

        const fileContent = await FileSystem.readAsStringAsync(filePath, {
            encoding: FileSystem.EncodingType.Base64,
        });

        const binaryString = atob(fileContent);
        const bytes = new Uint8Array(binaryString.length);
        for (let i = 0; i < binaryString.length; i++) {
            bytes[i] = binaryString.charCodeAt(i);
        }

        console.log(`[Firmware] Loaded ${bytes.length} bytes`);
        return bytes;
    }
}