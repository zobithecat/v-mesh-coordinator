// T-Deck BLE gateway (t-deck-os/docs/BLE_GATEWAY.md) — service UUID tail is ASCII "LoRa TDkOS"
const TD = (n: number) => `7e4c000${n}-0000-4c6f-5261-54446b4f5300`;
export const TDECK_SVC = TD(1);
export const TDECK_RX = TD(2); // notify: one envelope line per notification
export const TDECK_TX = TD(3); // write: chat text (≤ 60 B, no '!' lines)
export const TDECK_STATUS = TD(4); // read + notify: human-readable status string (READ_AUTHEN → forces bond)
export const TDECK_NOTE = TD(5); // notify: [seq,total] + codec2 bytes
export const TDECK_CTL = TD(6); // write: 'T<epoch>' clock sync

// Vehicle pager (pager-lora-seeeed/pager-vehicle) — Nordic UART Service, JSON lines
export const NUS_SVC = '6e400001-b5a3-f393-e0a9-e50e24dcca9e';
export const NUS_RX = '6e400002-b5a3-f393-e0a9-e50e24dcca9e'; // phone → device (write)
export const NUS_TX = '6e400003-b5a3-f393-e0a9-e50e24dcca9e'; // device → phone (notify)

export const SCAN_SERVICES = [TDECK_SVC, NUS_SVC];
export const uuidEq = (a: string | null | undefined, b: string) => !!a && a.toLowerCase() === b.toLowerCase();
