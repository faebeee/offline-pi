// Samples of what iw, dnsmasq and /proc/net/arp print, for the specs
// (ported from apps/network/tests/test_network.py). Named .spec.ts so the
// build leaves it out; it holds no tests itself.

export const IW_DEV = `phy#0
\tUnnamed/non-netdev interface
\t\twdev 0x2
\tInterface wlan0
\t\tifindex 3
\t\twdev 0x1
\t\taddr dc:a6:32:00:00:01
\t\tssid Outpost
\t\ttype AP
\t\tchannel 6 (2437 MHz), width: 20 MHz, center1: 2437 MHz
\t\ttxpower 31.00 dBm
`;

export const STATIONS = `Station 12:34:56:78:9a:bc (on wlan0)
\tinactive time:\t304 ms
\trx bytes:\t18816
\ttx bytes:\t5016
\tsignal:  \t-34 [-34] dBm
\tsignal avg:\t-35 dBm
\ttx bitrate:\t65.0 MBit/s MCS 7
\trx bitrate:\t54.0 MBit/s
\tauthorized:\tyes
\tconnected time:\t137 seconds
Station b8:27:eb:11:22:33 (on wlan0)
\tsignal:  \t-71 dBm
`;

export const LEASES = `1999999999 12:34:56:78:9a:bc 10.42.0.23 pixel-7 01:12:34:56:78:9a:bc
0 b8:27:eb:11:22:33 10.42.0.50 * *
`;

export const ARP = `IP address       HW type     Flags       HW address            Mask     Device
10.42.0.23       0x1         0x2         12:34:56:78:9a:bc     *        wlan0
10.42.0.99       0x1         0x0         00:00:00:00:00:00     *        wlan0
192.168.1.1      0x1         0x2         aa:aa:aa:aa:aa:aa     *        eth0
`;
