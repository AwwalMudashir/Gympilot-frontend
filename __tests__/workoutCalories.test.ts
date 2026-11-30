import {
  estimatedCaloriesForRepetitions,
  estimatedCaloriesForTotalRepetitions,
  estimatedWorkoutCalories,
} from '../src/features/workout/workoutCalories';
import type { WorkoutDay } from '../src/types/workout';

const workout: WorkoutDay = {
  day: 'MONDAY',
  title: 'Strength session',
  estimatedMinutes: 10,
  estimatedCalories: 8,
  exercises: [
    {
      id: 'item-1',
      exercise: {
        id: 'exercise-1',
        code: 'BODYWEIGHT_SQUAT',
        name: 'Bodyweight squat',
        instructions: 'Squat with control.',
        muscleGroup: 'Lower body',
        equipment: 'Bodyweight',
        cameraSupported: true,
        estimatedCaloriesPer10Minutes: 40,
      },
      sets: 4,
      targetRepetitions: 10,
      restSeconds: 30,
      order: 1,
      cameraSupported: true,
      estimatedCalories: 8,
    },
  ],
};

describe('dynamic workout calorie estimates', () => {
  it('scales the full exercise estimate by completed repetitions', () => {
    expect(
      estimatedCaloriesForTotalRepetitions(workout.exercises[0], 10),
    ).toBeCloseTo(2);
    expect(
      estimatedCaloriesForTotalRepetitions(workout.exercises[0], 25),
    ).toBeCloseTo(5);
  });

  it('calculates camera progress without requiring a plan item', () => {
    expect(estimatedCaloriesForRepetitions(8, 40, 15)).toBeCloseTo(3);
  });

  it('includes live repetitions from the current vision set', () => {
    expect(
      estimatedWorkoutCalories(
        workout,
        {},
        {
          exerciseId: 'exercise-1',
          setNumber: 2,
          repetitionsInCurrentSet: 5,
        },
      ),
    ).toBeCloseTo(3);
  });

  it('keeps credit for completed sets when the remainder is skipped', () => {
    expect(
      estimatedWorkoutCalories(workout, {
        'exercise-1': {
          completedSets: 1,
          completedRepetitions: 10,
          skipped: true,
        },
      }),
    ).toBeCloseTo(2);
  });

  it('never exceeds the planned estimate', () => {
    expect(
      estimatedCaloriesForTotalRepetitions(workout.exercises[0], 100),
    ).toBe(8);
  });
});
