const timePattern = /^([01]\d|2[0-3]):([0-5]\d)(?::[0-5]\d(?:\.\d+)?)?$/;

type ProfileFormValues = {
  age: number;
  heightCm: number;
  weightKg: number;
  workoutDurationMinutes: number;
  dailyWaterTargetMl: number;
  sleepTargetMinutes: number;
  preferredBedtime: string;
  preferredWakeTime: string;
  preferredWorkoutLocation: string;
  trainingDayCount: number;
};

function isWithin(value: number, minimum: number, maximum: number) {
  return Number.isFinite(value) && value >= minimum && value <= maximum;
}

export function normalizeProfileTime(
  value: string | undefined,
  fallback: string,
) {
  const match = value?.match(timePattern);

  return match ? `${match[1]}:${match[2]}` : fallback;
}

export function validateProfileForm(values: ProfileFormValues) {
  if (values.trainingDayCount < 1 || values.trainingDayCount > 7) {
    return 'Choose at least one training day.';
  }

  if (!isWithin(values.age, 13, 120)) {
    return 'Age must be between 13 and 120.';
  }

  if (!isWithin(values.heightCm, 80, 250)) {
    return 'Height must be between 80 and 250 cm.';
  }

  if (!isWithin(values.weightKg, 25, 400)) {
    return 'Weight must be between 25 and 400 kg.';
  }

  if (!isWithin(values.workoutDurationMinutes, 10, 300)) {
    return 'Session duration must be between 10 and 300 minutes.';
  }

  if (!isWithin(values.dailyWaterTargetMl, 250, 10000)) {
    return 'Daily water target must be between 250 and 10,000 ml.';
  }

  if (!isWithin(values.sleepTargetMinutes, 180, 900)) {
    return 'Sleep target must be between 180 and 900 minutes.';
  }

  if (!timePattern.test(values.preferredBedtime)) {
    return 'Enter bedtime in 24-hour HH:MM format, for example 22:30.';
  }

  if (!timePattern.test(values.preferredWakeTime)) {
    return 'Enter wake time in 24-hour HH:MM format, for example 06:30.';
  }

  if (!values.preferredWorkoutLocation.trim()) {
    return 'Enter your preferred workout location.';
  }

  return undefined;
}
