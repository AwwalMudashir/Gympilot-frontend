import { create } from 'zustand';

import type { CompletedVisionSet } from '../types/vision';

type VisionWorkoutState = {
  completedSets: Record<string, CompletedVisionSet>;
  animationOnlySessions: Record<string, true>;
  cameraProgress: Record<string, number>;
  pausedTimers: Record<string, true>;
  publish: (result: CompletedVisionSet) => void;
  clear: (resultKey: string) => void;
  preferAnimation: (workoutSessionId: string) => void;
  allowCamera: (workoutSessionId: string) => void;
  saveCameraProgress: (resultKey: string, repetitions: number) => void;
  setWorkoutTimerPaused: (workoutSessionId: string, paused: boolean) => void;
};

export const useVisionWorkoutStore = create<VisionWorkoutState>(set => ({
  completedSets: {},
  animationOnlySessions: {},
  cameraProgress: {},
  pausedTimers: {},
  publish: result =>
    set(state => ({
      completedSets: {
        ...state.completedSets,
        [result.resultKey]: result,
      },
    })),
  clear: resultKey =>
    set(state => {
      const completedSets = { ...state.completedSets };
      const cameraProgress = { ...state.cameraProgress };
      delete completedSets[resultKey];
      delete cameraProgress[resultKey];
      return { cameraProgress, completedSets };
    }),
  preferAnimation: workoutSessionId =>
    set(state => ({
      animationOnlySessions: {
        ...state.animationOnlySessions,
        [workoutSessionId]: true,
      },
    })),
  allowCamera: workoutSessionId =>
    set(state => {
      const animationOnlySessions = { ...state.animationOnlySessions };
      delete animationOnlySessions[workoutSessionId];
      return { animationOnlySessions };
    }),
  saveCameraProgress: (resultKey, repetitions) =>
    set(state => ({
      cameraProgress: {
        ...state.cameraProgress,
        [resultKey]: Math.max(
          state.cameraProgress[resultKey] ?? 0,
          repetitions,
        ),
      },
    })),
  setWorkoutTimerPaused: (workoutSessionId, paused) =>
    set(state => {
      const pausedTimers = { ...state.pausedTimers };
      if (paused) pausedTimers[workoutSessionId] = true;
      else delete pausedTimers[workoutSessionId];
      return { pausedTimers };
    }),
}));
