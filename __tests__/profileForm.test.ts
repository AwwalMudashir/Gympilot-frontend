import {
  normalizeProfileTime,
  validateProfileForm,
} from '../src/features/profileForm';

const validProfileForm = {
  age: 25,
  heightCm: 178,
  weightKg: 76,
  workoutDurationMinutes: 30,
  dailyWaterTargetMl: 2000,
  sleepTargetMinutes: 480,
  preferredBedtime: '22:30',
  preferredWakeTime: '06:30',
  preferredWorkoutLocation: 'Home',
  trainingDayCount: 4,
};

describe('profile form helpers', () => {
  it('normalizes a backend LocalTime value for the mobile time field', () => {
    expect(normalizeProfileTime('22:30:00', '21:00')).toBe('22:30');
    expect(normalizeProfileTime('06:30:00.000', '07:00')).toBe('06:30');
  });

  it('accepts a valid four-day training schedule', () => {
    expect(validateProfileForm(validProfileForm)).toBeUndefined();
  });

  it('returns the exact invalid field instead of a combined fallback', () => {
    expect(
      validateProfileForm({ ...validProfileForm, sleepTargetMinutes: 0 }),
    ).toBe('Sleep target must be between 180 and 900 minutes.');
  });
});
