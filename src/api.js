export const API_BASE_URL = 'https://layerforge-api.hancyrust.workers.dev';

export async function apiFetch(path, { method = 'GET', body, token, timeoutMs = 15000 } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const headers = { Accept: 'application/json' };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(`${API_BASE_URL}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
    let data;
    try { data = await res.json(); } catch { data = null; }
    if (!res.ok || data?.ok === false) {
      const err = new Error(data?.error || (res.status === 401 ? '登录凭证无效' : `网络请求失败（${res.status}）`));
      err.status = res.status;
      throw err;
    }
    return data;
  } catch (err) {
    if (err.name === 'AbortError') throw new Error('网络请求超时，请检查网络后重试');
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchCloudShop() {
  const data = await apiFetch('/api/shop', { timeoutMs: 12000 });
  return data.shop;
}

export function inquiryStatusUrl(inquiryNo, token) {
  const url = new URL(window.location.href);
  url.search = '';
  url.hash = '';
  url.searchParams.set('inquiry', inquiryNo);
  url.searchParams.set('token', token);
  return url.toString();
}
