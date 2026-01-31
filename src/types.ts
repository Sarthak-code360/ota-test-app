export interface BleDevice {
    id: string;
    name?: string;
    rssi?: number;
}

export const BLE_UUIDS = {
    OTA_SERVICE: '12345678-1234-5678-9ABC-DEF012345678',
    OTA_DATA: '87654321-4321-8765-CBA9-FEDCBA987654',
    OTA_CONTROL: '11111111-2222-3333-4444-555555555555',
    OTA_STATUS_CHAR: 'AAAAAAAA-BBBB-CCCC-DDDD-EEEEEEEEEEEE',
};

export interface FirmwareMetadata {
    version: string;
    url: string;
    size: number;
    sha256: string;
    signature?: string;
    date?: string;
    notes?: string;
}