function getBaseUrl(): string {
  const envUrl = import.meta.env.VITE_API_URL || import.meta.env.VITE_API_BASE_URL;
  if (envUrl) {
    const trimmed = envUrl.trim().replace(/\/+$/, '');
    return trimmed.endsWith('/api') ? trimmed : `${trimmed}/api`;
  }
  if (typeof window !== 'undefined' && window.localStorage) {
    const custom = window.localStorage.getItem('krewplay_api_url');
    if (custom) return custom;
  }
  if (import.meta.env.PROD) {
    console.warn('[KrewPlay] VITE_API_URL not set in production! Falling back to relative /api');
    return '/api';
  }
  // When accessed via ngrok or LAN on mobile devices, use relative path proxied by Vite
  if (typeof window !== 'undefined' && window.location.hostname !== 'localhost' && window.location.hostname !== '127.0.0.1') {
    return '/api';
  }
  return 'http://localhost:5000/api';
}

function getSocketUrl(): string {
  if (import.meta.env.VITE_SOCKET_URL) {
    return import.meta.env.VITE_SOCKET_URL.trim().replace(/\/+$/, '');
  }
  const apiUrl = import.meta.env.VITE_API_URL || import.meta.env.VITE_API_BASE_URL;
  if (apiUrl) {
    return apiUrl.trim().replace(/\/api\/?$/, '').replace(/\/+$/, '');
  }
  if (typeof window !== 'undefined' && window.localStorage) {
    const custom = window.localStorage.getItem('krewplay_socket_url');
    if (custom) return custom;
  }
  if (import.meta.env.PROD) {
    console.warn('[KrewPlay] VITE_SOCKET_URL not set in production! Using window.location.origin');
    return typeof window !== 'undefined' ? window.location.origin : '';
  }
  // When accessed via ngrok or LAN on mobile devices, connect via window.location.origin proxied by Vite
  if (typeof window !== 'undefined' && window.location.hostname !== 'localhost' && window.location.hostname !== '127.0.0.1') {
    return window.location.origin;
  }
  return 'http://localhost:5000';
}

export const API_BASE_URL = getBaseUrl();
export const SOCKET_URL = getSocketUrl();

export const DEFAULT_MAX_UPLOAD_SIZE_MB = 10240;
export const DEFAULT_MAX_UPLOAD_SIZE_BYTES = DEFAULT_MAX_UPLOAD_SIZE_MB * 1024 * 1024;
