export const environment = {
  apiBaseUrl: 'https://gympilot-backend-zjzy.onrender.com/api',
  // Android reaches the local Python service through `adb reverse tcp:8000 tcp:8000`.
  visionBaseUrl: 'http://127.0.0.1:8000',
} as const;
