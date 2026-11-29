import { create } from 'zustand';

import type { CompletedVisionSet } from '../types/vision';

type VisionWorkoutState = {
  completedSets: Record<string, CompletedVisionSet>;
  animationOnlySessions: Record<string, true>;
  publish: (result: CompletedVisionSet) => void;
  clear: (resultKey: string) => void;
  preferAnimation: (workoutSessionId: string) => void;
};

export const useVisionWorkoutStore = create<VisionWorkoutState>(set => ({
  completedSets: {},
  animationOnlySessions: {},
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
      delete completedSets[resultKey];
      return { completedSets };
    }),
  preferAnimation: workoutSessionId =>
    set(state => ({
      animationOnlySessions: {
        ...state.animationOnlySessions,
        [workoutSessionId]: true,
      },
    })),
}));
