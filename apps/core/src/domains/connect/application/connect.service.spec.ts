import assert from 'node:assert/strict';
import type { NetworkInterfaceInfo } from 'node:os';
import { test } from 'node:test';
import { connectAddresses } from './connect.service';

const v4 = (address: string, internal = false) => ({ address, family: 'IPv4', internal }) as NetworkInterfaceInfo;

test('addresses: local IPv4 of the interfaces people use, the hotspot first', () => {
  const ifaces = {
    lo: [v4('127.0.0.1', true)],
    eth0: [v4('192.168.1.20'), { address: 'fe80::1', family: 'IPv6', internal: false } as NetworkInterfaceInfo],
    wlan0: [v4('10.42.0.1')],
    podman0: [v4('10.88.0.1')],
    usb0: [v4('8.8.4.4')],
  };
  const a = connectAddresses(ifaces, { scheme: 'https', port: 8080, hotspotIface: 'wlan0', hotspotName: 'outpost' });
  assert.deepEqual(
    a.map((x) => [x.url, x.label]),
    [
      ['https://10.42.0.1:8080', 'Hotspot'],
      ['https://outpost.local:8080', 'Name on the hotspot'],
      ['https://192.168.1.20:8080', 'Cable (eth0)'],
    ],
  );
  const plain = connectAddresses({ wlan0: [v4('192.168.1.5')] }, { scheme: 'http', port: 80, hotspotIface: null, hotspotName: null });
  assert.deepEqual(plain, [{ url: 'http://192.168.1.5', label: 'Wi-Fi (wlan0)', hotspot: false }]);
});

test('addresses: with the captive portal the hotspot name goes without a port', () => {
  const a = connectAddresses({ wlan0: [v4('10.42.0.1')] }, { scheme: 'https', port: 8080, hotspotIface: 'wlan0', hotspotName: 'outpost', hotspotPortal: true });
  assert.deepEqual(
    a.map((x) => x.url),
    ['https://10.42.0.1:8080', 'https://outpost.local'],
  );
});
