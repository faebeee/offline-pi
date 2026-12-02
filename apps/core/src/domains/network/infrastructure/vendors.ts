// MAC address -> manufacturer, offline.
//
// The IEEE registries come with Debian's ieee-data package (in core's
// image, MODULE_BINS.ouiDir): oui.csv (MA-L, 24-bit prefixes), mam.csv
// (MA-M, 28-bit) and oui36.csv (MA-S, 36-bit). Columns: Registry,
// Assignment (hex), Organization Name, Organization Address.
//
// Phones and laptops mostly join Wi-Fi with a randomized ("private") address
// per network. Those have the locally administered bit set and belong to no
// manufacturer, so they are reported as randomized instead of a vendor.
import { Logger } from '@nestjs/common';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const FILES = ['oui.csv', 'mam.csv', 'oui36.csv'];

/** Locally administered address (bit 1 of the first octet). */
export function isRandomized(mac: string): boolean {
  const n = parseInt(mac.slice(0, 2), 16);
  return Number.isFinite(n) && /^[0-9a-fA-F]{2}/.test(mac) ? (n & 0x02) !== 0 : false;
}

/** The rows of a CSV file (RFC 4180: quoted fields, "" inside quotes). */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += ch;
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += ch;
  }
  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

export class Vendors {
  private readonly logger = new Logger('NetworkVendors');
  /** hex prefix (6, 7 or 9 digits, upper case) -> organization */
  private readonly prefixes = new Map<string, string>();

  constructor(dir: string) {
    for (const name of FILES) {
      let text: string;
      try {
        text = readFileSync(join(dir, name), 'utf8');
      } catch {
        continue;
      }
      for (const row of parseCsv(text)) {
        if (row.length >= 3 && row[0] !== 'Registry') this.prefixes.set(row[1].trim().toUpperCase(), row[2].trim());
      }
    }
    if (this.prefixes.size) this.logger.log(`vendor database: ${this.prefixes.size} prefixes from ${dir}`);
    else this.logger.warn(`no vendor database in ${dir}: vendors stay unknown`);
  }

  get size(): number {
    return this.prefixes.size;
  }

  lookup(mac: string): string | null {
    if (isRandomized(mac)) return null;
    const hex = mac.replace(/:/g, '').toUpperCase();
    for (const n of [9, 7, 6]) {
      // most specific assignment first
      const org = this.prefixes.get(hex.slice(0, n));
      if (org) return org;
    }
    return null;
  }
}
