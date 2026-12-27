import { requireOptionalNativeModule } from 'expo';
import { PermissionsAndroid, Platform } from 'react-native';

export interface RawSms {
  /** Android's message id (stable per device). */
  id: string;
  address: string;
  body: string;
  /** Epoch ms. */
  date: number;
}

interface SmsReaderNative {
  hasPermission(): boolean;
  readMessages(sinceMs: number, limit: number, addresses: string[]): Promise<RawSms[]>;
  senders(limit: number): Promise<{ address: string; count: number; sample: string | null }[]>;
}

// Null on web, in tests, or in a build without the module.
const native = requireOptionalNativeModule<SmsReaderNative>('SmsReader');

export const smsAvailable = Platform.OS === 'android' && native != null;

export function hasSmsPermission(): boolean {
  return smsAvailable ? native!.hasPermission() : false;
}

export async function requestSmsPermission(): Promise<boolean> {
  if (!smsAvailable) return false;
  const res = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.READ_SMS, {
    title: 'Read bank messages',
    message: 'MoneyBunny reads messages from the senders you choose (like Al Ahly) to suggest transactions. Messages never leave your phone.',
    buttonPositive: 'Allow',
    buttonNegative: 'Not now',
  });
  return res === PermissionsAndroid.RESULTS.GRANTED;
}

export async function readMessages(sinceMs: number, addresses: string[], limit = 5000): Promise<RawSms[]> {
  if (!smsAvailable || !hasSmsPermission()) return [];
  return native!.readMessages(sinceMs, limit, addresses);
}

export async function listSenders(limit = 40) {
  if (!smsAvailable || !hasSmsPermission()) return [];
  return native!.senders(limit);
}
