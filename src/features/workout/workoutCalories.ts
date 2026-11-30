import type { WorkoutDay, WorkoutPlanItem } from '../../types/workout';

type CompletedExerciseProgress = Record<
  string,
  { completedSets: number; completedRepetitions: number; skipped: boolean }
>;

export function estimatedCaloriesForTotalRepetitions(
  item: WorkoutPlanItem,
  completedTotalRepetitions: number,
) {
  return estimatedCaloriesForRepetitions(
    item.estimatedCalories,
    item.sets * item.targetRepetitions,
    completedTotalRepetitions,
  );
}

export function estimatedCaloriesForRepetitions(
  estimatedTotalCalories: number,
  plannedTotalRepetitions: number,
  completedTotalRepetitions: number,
) {
  const planned = Math.max(1, plannedTotalRepetitions);
  const completed = Math.min(planned, Math.max(0, completedTotalRepetitions));

  return Math.max(0, estimatedTotalCalories) * (completed / planned);
}

export function estimatedWorkoutCalories(
  workout: WorkoutDay,
  progress: CompletedExerciseProgress,
  active?: {
    exerciseId: string;
    setNumber: number;
    repetitionsInCurrentSet: number;
  },
) {
  return workout.exercises.reduce((total, item) => {
    const completed = progress[item.exercise.id];
    const storedTotalRepetitions =
      Math.max(0, completed?.completedSets ?? 0) *
      Math.max(0, completed?.completedRepetitions ?? 0);
    const activeTotalRepetitions =
      active?.exerciseId === item.exercise.id
        ? Math.max(0, active.setNumber - 1) * item.targetRepetitions +
          Math.max(0, active.repetitionsInCurrentSet)
        : 0;

    return (
      total +
      estimatedCaloriesForTotalRepetitions(
        item,
        Math.max(storedTotalRepetitions, activeTotalRepetitions),
      )
    );
  }, 0);
}
