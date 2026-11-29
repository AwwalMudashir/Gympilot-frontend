import { useVisionWorkoutStore } from '../src/store/visionWorkoutStore';

describe('vision workout state', () => {
  beforeEach(() => {
    useVisionWorkoutStore.setState({
      animationOnlySessions: {},
      cameraProgress: {},
      completedSets: {},
    });
  });

  it('preserves the highest cumulative repetition count across camera exits', () => {
    const { saveCameraProgress } = useVisionWorkoutStore.getState();

    saveCameraProgress('result-1', 3);
    saveCameraProgress('result-1', 2);
    saveCameraProgress('result-1', 6);

    expect(useVisionWorkoutStore.getState().cameraProgress['result-1']).toBe(6);
  });

  it('lets a workout return to camera coaching after choosing animation', () => {
    const { allowCamera, preferAnimation } = useVisionWorkoutStore.getState();

    preferAnimation('session-1');
    expect(
      useVisionWorkoutStore.getState().animationOnlySessions['session-1'],
    ).toBe(true);

    allowCamera('session-1');
    expect(
      useVisionWorkoutStore.getState().animationOnlySessions['session-1'],
    ).toBeUndefined();
  });
});
