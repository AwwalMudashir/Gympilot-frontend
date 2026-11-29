import { NativeModules, Platform } from 'react-native';
import { useEffect } from 'react';

type KeepAwakeNativeModule = {
  activate: () => void;
  deactivate: () => void;
};

const keepAwake = NativeModules.GymBroKeepAwake as
  | KeepAwakeNativeModule
  | undefined;

export function useKeepAwake(enabled = true) {
  useEffect(() => {
    if (!enabled || Platform.OS !== 'android' || !keepAwake) return;

    keepAwake.activate();
    return () => keepAwake.deactivate();
  }, [enabled]);
}
