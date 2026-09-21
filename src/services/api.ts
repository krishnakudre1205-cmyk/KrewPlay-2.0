import axios from 'axios';
import { API_BASE_URL } from '../config/api';

export const apiClient = axios.create({
  baseURL: API_BASE_URL,
  headers: {
    'Content-Type': 'application/json',
  },
});

apiClient.interceptors.request.use((config) => {
  if (config.headers && typeof config.headers.set === 'function') {
    config.headers.set('ngrok-skip-browser-warning', '69420');
  } else {
    config.headers = config.headers || {};
    config.headers['ngrok-skip-browser-warning'] = '69420';
  }

  // Retrieve token from dedicated 'token' key or extract from 'user' session
  let token = localStorage.getItem('token');
  if (!token) {
    try {
      const userStr = localStorage.getItem('user');
      if (userStr) {
        const user = JSON.parse(userStr);
        if (user && typeof user.token === 'string' && user.token && user.token !== 'dev-token') {
          token = user.token;
          // Synchronize back to 'token' key for consistency
          localStorage.setItem('token', user.token);
        }
      }
    } catch {
      // Ignore JSON parse errors from invalid local storage
    }
  }

  if (token && token !== 'dev-token') {
    if (config.headers && typeof config.headers.set === 'function') {
      config.headers.set('Authorization', `Bearer ${token}`);
    } else {
      config.headers = config.headers || {};
      config.headers.Authorization = `Bearer ${token}`;
    }
  }

  // When sending FormData (e.g., video upload), let the browser set the boundary
  if (typeof FormData !== 'undefined' && config.data instanceof FormData) {
    if (config.headers && typeof config.headers.delete === 'function') {
      config.headers.delete('Content-Type');
    } else if (config.headers) {
      delete config.headers['Content-Type'];
    }
  }

  return config;
});

apiClient.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error.response && error.response.status === 401) {
      // Clear token and clean up invalid token from user session
      localStorage.removeItem('token');
      try {
        const userStr = localStorage.getItem('user');
        if (userStr) {
          const user = JSON.parse(userStr);
          delete user.token;
          localStorage.setItem('user', JSON.stringify(user));
        }
      } catch {}
    }
    return Promise.reject(error);
  }
);

