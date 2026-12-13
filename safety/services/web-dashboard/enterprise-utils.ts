import axios from 'axios';
import cryptoNode from 'crypto';
import dns from 'dns';
import http from 'http';
import https from 'https';
import net from 'net';

export function isPrivateAddress(address: string): boolean {
  const value = address.toLowerCase().replace(/^\[|\]$/g, '');
  if (net.isIPv4(value)) {
    const [a, b] = value.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || a >= 224
      || (a === 100 && b >= 64 && b <= 127)
      || (a === 169 && b === 254)
      || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 168)
      || (a === 198 && (b === 18 || b === 19));
  }
  if (net.isIPv6(value)) {
    if (value.startsWith('::ffff:')) return isPrivateAddress(value.slice(7));
    return value === '::' || value === '::1'
      || value.startsWith('fc') || value.startsWith('fd')
      || /^fe[89ab]/.test(value) || value.startsWith('ff');
  }
  return true;
}

const allowPrivateTargets = () => process.env.ENTERPRISE_WEBHOOK_ALLOW_PRIVATE === 'true';

// Resolves the hostname at connect time and refuses internal addresses (also covers redirects and DNS rebinding).
const publicOnlyLookup: any = (hostname: string, options: any, callback: any) => {
  dns.lookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return callback(err);
    const list = addresses as unknown as dns.LookupAddress[];
    if (!list.length || (!allowPrivateTargets() && list.some((entry) => isPrivateAddress(entry.address)))) {
      return callback(new Error(`Refusing to send webhook to a private or internal address (${hostname})`));
    }
    if (options?.all) return callback(null, list);
    callback(null, list[0].address, list[0].family);
  });
};

const webhookHttpAgent = new http.Agent({ lookup: publicOnlyLookup } as any);
const webhookHttpsAgent = new https.Agent({ lookup: publicOnlyLookup } as any);

export function getWebhookUrlError(targetUrl: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(String(targetUrl).trim());
  } catch {
    return 'Webhook URL must be a valid http or https URL';
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return 'Webhook URL must be a valid http or https URL';
  }
  const host = parsed.hostname.replace(/^\[|\]$/g, '');
  if (!allowPrivateTargets() && (host === 'localhost' || host.endsWith('.localhost') || (net.isIP(host) && isPrivateAddress(host)))) {
    return 'Webhook URL must not point to a private or internal address';
  }
  return null;
}


export async function sendEnterpriseAgeVerifyCallback(
    targetUrl: string,
    payload: { mail: string; userid: string | null; dob?: string | null; status: 'approved' | 'denied' },
    secretKey?: string
  ) {
    try {
      const urlError = getWebhookUrlError(targetUrl);
      if (urlError) {
        return { success: false, statusCode: 0, error: urlError };
      }

      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'User-Agent': 'BeSafe-Enterprise-Verify/1.0',
      };
      if (secretKey) {
        const signature = cryptoNode
          .createHmac('sha256', secretKey)
          .update(JSON.stringify(payload))
          .digest('hex');
        headers['X-Signature-SHA256'] = signature;
      }

      const response = await axios.post(targetUrl, payload, {
        headers,
        timeout: 10000,
        httpAgent: webhookHttpAgent,
        httpsAgent: webhookHttpsAgent,
        validateStatus: () => true
      });

      const isSuccess = response.status >= 200 && response.status < 300;
      return {
        success: isSuccess,
        statusCode: response.status,
        data: typeof response.data === 'string' ? response.data.slice(0, 500) : response.data
      };
    } catch (err: any) {
      return {
        success: false,
        statusCode: err.response?.status || 0,
        error: err.message || 'Failed to dispatch webhook callback'
      };
    }
  }
