import { StatusBar } from 'expo-status-bar';
import { StyleSheet, Text, View, Button, ScrollView, Alert, ActivityIndicator } from 'react-native';
import { useState, useEffect } from 'react';
import BleConnectionManager from './src/BleConnectionManager';
import OTAManager from './src/OTAManager';
import { FirmwareService } from './src/FirmwareService';
import { Device } from 'react-native-ble-plx';
import { FirmwareMetadata } from './src/types';

type Screen = 'scan' | 'download' | 'install';

export default function App() {
  const [screen, setScreen] = useState<Screen>('scan');
  const [devices, setDevices] = useState<Device[]>([]);
  const [connected, setConnected] = useState(false);
  const [connectedDeviceName, setConnectedDeviceName] = useState('');

  const [firmware, setFirmware] = useState<FirmwareMetadata | null>(null);
  const [downloadProgress, setDownloadProgress] = useState(0);
  const [downloadedPath, setDownloadedPath] = useState('');
  const [downloading, setDownloading] = useState(false);

  const [installProgress, setInstallProgress] = useState(0);
  const [installing, setInstalling] = useState(false);

  const [log, setLog] = useState<string[]>([]);

  const addLog = (msg: string) => {
    const time = new Date().toLocaleTimeString();
    setLog(prev => [`[${time}] ${msg}`, ...prev].slice(0, 20));
    console.log(msg);
  };

  // SCAN SCREEN
  const handleScan = async () => {
    setDevices([]);
    addLog('Scanning for devices...');

    const foundDevices = new Map<string, Device>();

    await BleConnectionManager.scanForDevices((device) => {
      if (!foundDevices.has(device.id)) {
        foundDevices.set(device.id, device);
        setDevices(Array.from(foundDevices.values()));
        addLog(`Found: ${device.name || 'Unknown'}`);
      }
    }, 5000);

    addLog('Scan complete');
  };

  const handleConnect = async (device: Device) => {
    try {
      addLog(`Connecting to ${device.name}...`);
      await BleConnectionManager.connect(device.id);
      setConnected(true);
      setConnectedDeviceName(device.name || device.id);
      addLog('Connected!');

      const debugInfo = BleConnectionManager.getDebugInfo();
      addLog(`MTU: ${debugInfo.maxWriteSize + 3} bytes`);

      setScreen('download');
    } catch (error) {
      addLog(`Connection error: ${error}`);
      Alert.alert('Error', String(error));
    }
  };

  const handleDisconnect = async () => {
    await BleConnectionManager.disconnect();
    setConnected(false);
    setConnectedDeviceName('');
    setScreen('scan');
    addLog('Disconnected');
  };

  // DOWNLOAD SCREEN
  const handleCheckUpdates = async () => {
    try {
      addLog('Checking for firmware updates...');
      const metadata = await FirmwareService.checkForUpdates();
      setFirmware(metadata);
      addLog(`Update available: v${metadata.version} (${(metadata.size / 1024 / 1024).toFixed(2)} MB)`);
    } catch (error) {
      addLog(`Check failed: ${error}`);
      Alert.alert('Error', 'Failed to check for updates');
    }
  };

  const handleDownload = async () => {
    if (!firmware) return;

    try {
      setDownloading(true);
      setDownloadProgress(0);
      addLog('Downloading firmware...');

      const path = await FirmwareService.downloadFirmware(firmware, (progress) => {
        setDownloadProgress(progress);
      });

      setDownloadedPath(path);
      addLog(`Download complete: ${path}`);
      Alert.alert('Success', 'Firmware downloaded successfully');
    } catch (error) {
      addLog(`Download failed: ${error}`);
      Alert.alert('Error', String(error));
    } finally {
      setDownloading(false);
    }
  };

  // INSTALL SCREEN
  const handleInstall = async () => {
    if (!downloadedPath || !firmware) {
      Alert.alert('Error', 'No firmware file available');
      return;
    }

    const isConnected = await BleConnectionManager.checkConnection();
    if (!isConnected) {
      Alert.alert('Error', 'Device not connected');
      return;
    }

    Alert.alert(
      'Install Firmware',
      'This will update your device. Do not disconnect during installation.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Install', onPress: performInstall },
      ]
    );
  };

  const performInstall = async () => {
    try {
      setInstalling(true);
      setInstallProgress(0);
      addLog('Loading firmware file...');

      const firmwareBytes = await FirmwareService.loadFirmwareBytes(downloadedPath);
      addLog(`Loaded ${firmwareBytes.length} bytes`);

      addLog('Starting OTA transfer...');

      await OTAManager.sendFirmwareToDevice(
        firmwareBytes,
        {
          version: firmware!.version,
          size: firmwareBytes.length,
          sha256: firmware!.sha256,
          signature: firmware!.signature,
        },
        (sent, total) => {
          const progress = (sent / total) * 100;
          setInstallProgress(progress);

          if (progress % 10 < 1) {
            addLog(`Install: ${progress.toFixed(0)}%`);
          }
        }
      );

      addLog('✓ Installation complete!');
      Alert.alert('Success', 'Firmware installed successfully');
    } catch (error) {
      addLog(`Install failed: ${error}`);
      Alert.alert('Error', String(error));
    } finally {
      setInstalling(false);
    }
  };

  const handleAbort = async () => {
    Alert.alert(
      'Cancel Update',
      'Are you sure?',
      [
        { text: 'No', style: 'cancel' },
        {
          text: 'Yes',
          style: 'destructive',
          onPress: async () => {
            await OTAManager.abortUpdate();
            setInstalling(false);
            addLog('Update cancelled');
          },
        },
      ]
    );
  };

  useEffect(() => {
    if (screen === 'download' && !firmware) {
      handleCheckUpdates();
    }
  }, [screen]);

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <Text style={styles.title}>BLE OTA Test</Text>
        {connected && (
          <View style={styles.connectionBadge}>
            <View style={styles.dot} />
            <Text style={styles.connectionText}>{connectedDeviceName}</Text>
          </View>
        )}
      </View>

      {/* SCREEN: SCAN */}
      {screen === 'scan' && (
        <View style={styles.content}>
          <Button title="Scan for Devices" onPress={handleScan} />

          <ScrollView style={styles.deviceList}>
            {devices.map((device) => (
              <View key={device.id} style={styles.deviceItem}>
                <Text style={styles.deviceName}>{device.name || 'Unknown'}</Text>
                <Button title="Connect" onPress={() => handleConnect(device)} />
              </View>
            ))}
          </ScrollView>
        </View>
      )}

      {/* SCREEN: DOWNLOAD */}
      {screen === 'download' && (
        <View style={styles.content}>
          <Button title="← Disconnect" onPress={handleDisconnect} color="red" />

          {firmware && (
            <View style={styles.card}>
              <Text style={styles.cardTitle}>Firmware Update Available</Text>
              <Text>Version: {firmware.version}</Text>
              <Text>Size: {(firmware.size / 1024 / 1024).toFixed(2)} MB</Text>
              {firmware.notes && <Text style={styles.notes}>{firmware.notes}</Text>}
            </View>
          )}

          {downloading && (
            <View style={styles.progressContainer}>
              <Text>Downloading: {downloadProgress.toFixed(1)}%</Text>
              <View style={styles.progressBar}>
                <View style={[styles.progressFill, { width: `${downloadProgress}%` }]} />
              </View>
            </View>
          )}

          <Button
            title={downloadedPath ? "Downloaded ✓" : "Download Firmware"}
            onPress={handleDownload}
            disabled={!firmware || downloading || !!downloadedPath}
          />

          {downloadedPath && (
            <Button
              title="Install on Device →"
              onPress={() => setScreen('install')}
              color="green"
            />
          )}
        </View>
      )}

      {/* SCREEN: INSTALL */}
      {screen === 'install' && (
        <View style={styles.content}>
          <Button title="← Back" onPress={() => setScreen('download')} />

          {installing ? (
            <>
              <View style={styles.progressContainer}>
                <ActivityIndicator size="large" color="green" />
                <Text style={styles.installText}>Installing Firmware</Text>
                <Text style={styles.installProgress}>{installProgress.toFixed(1)}%</Text>
                <View style={styles.progressBar}>
                  <View style={[styles.progressFill, { width: `${installProgress}%`, backgroundColor: 'green' }]} />
                </View>
                <Text style={styles.warning}>⚠️ Do not disconnect</Text>
              </View>

              <Button title="Cancel Update" onPress={handleAbort} color="red" />
            </>
          ) : (
            <Button title="Install Firmware" onPress={handleInstall} color="green" />
          )}
        </View>
      )}

      {/* LOG */}
      <View style={styles.logContainer}>
        <Text style={styles.logTitle}>Activity Log</Text>
        <ScrollView style={styles.logScroll}>
          {log.map((line, i) => (
            <Text key={i} style={styles.logText}>{line}</Text>
          ))}
        </ScrollView>
      </View>

      <StatusBar style="auto" />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f5f5f5', paddingTop: 50 },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 20,
    backgroundColor: '#fff',
    borderBottomWidth: 1,
    borderColor: '#ddd',
  },
  title: { fontSize: 24, fontWeight: 'bold' },
  connectionBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#e8f5e9',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 20,
  },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#4caf50', marginRight: 6 },
  connectionText: { fontSize: 12, fontWeight: '600', color: '#2e7d32' },

  content: { flex: 1, padding: 20 },

  deviceList: { marginTop: 20 },
  deviceItem: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 15,
    backgroundColor: '#fff',
    marginBottom: 10,
    borderRadius: 8,
  },
  deviceName: { fontSize: 16, fontWeight: '500' },

  card: {
    backgroundColor: '#fff',
    padding: 20,
    borderRadius: 12,
    marginVertical: 20,
    shadowColor: '#000',
    shadowOpacity: 0.1,
    shadowRadius: 8,
    elevation: 3,
  },
  cardTitle: { fontSize: 18, fontWeight: 'bold', marginBottom: 12 },
  notes: { marginTop: 12, fontSize: 14, color: '#666', fontStyle: 'italic' },

  progressContainer: {
    backgroundColor: '#fff',
    padding: 20,
    borderRadius: 12,
    marginVertical: 20,
    alignItems: 'center',
  },
  installText: { fontSize: 18, fontWeight: '600', marginVertical: 12 },
  installProgress: { fontSize: 32, fontWeight: 'bold', color: '#4caf50', marginVertical: 8 },
  progressBar: {
    width: '100%',
    height: 8,
    backgroundColor: '#e0e0e0',
    borderRadius: 4,
    overflow: 'hidden',
    marginVertical: 12,
  },
  progressFill: { height: '100%', backgroundColor: '#2196f3' },
  warning: { fontSize: 14, color: '#f44336', fontWeight: '600', marginTop: 8 },

  logContainer: {
    backgroundColor: '#fff',
    borderTopWidth: 1,
    borderColor: '#ddd',
    padding: 16,
    maxHeight: 200,
  },
  logTitle: { fontSize: 14, fontWeight: '600', marginBottom: 8 },
  logScroll: { maxHeight: 150 },
  logText: {
    fontSize: 11,
    fontFamily: 'monospace',
    color: '#666',
    marginBottom: 4,
  },
});