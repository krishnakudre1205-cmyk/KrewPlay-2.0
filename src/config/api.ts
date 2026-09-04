function getBaseUrl(): string {
  if (import.meta.env.VITE_API_BASE_URL) {
    return import.meta.env.VITE_API_BASE_URL;
  }
  if (typeof window !== 'undefined' && window.localStorage) {
    const custom = window.localStorage.getItem('krewplay_api_url');
    if (custom) return custom;
  }
  return 'http://localhost:5000/api';
}

function getSocketUrl(): string {
  if (import.meta.env.VITE_SOCKET_URL) {
    return import.meta.env.VITE_SOCKET_URL;
  }
  if (typeof window !== 'undefined' && window.localStorage) {
    const custom = window.localStorage.getItem('krewplay_socket_url');
    if (custom) return custom;
  }
  return 'http://localhost:5000';
}

export const API_BASE_URL = getBaseUrl();
export const SOCKET_URL = getSocketUrl();
