import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useMemo, useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';

import { AppIcon } from '../../components/AppIcon';
import { Card } from '../../components/Card';
import { PrimaryButton } from '../../components/PrimaryButton';
import { Screen } from '../../components/Screen';
import { StatusNotice } from '../../components/StatusNotice';
import { GuidedWorkoutRunner } from '../../features/workout/GuidedWorkoutRunner';
import { RECOVERY_SECONDS } from '../../features/workout/workoutTiming';
import type { MainStackParamList } from '../../navigation/types';
import { apiErrorMessage } from '../../services/http';
import { workoutApi } from '../../services/workoutApi';
import { useTheme } from '../../theme/ThemeProvider';
import { fonts } from '../../theme/typography';
import type { DayOfWeek } from '../../types/profile';
import type {
  ExerciseCompletion,
  WorkoutDay,
  WorkoutProgressCheckpoint,
  WorkoutSession,
} from '../../types/workout';

type Props = NativeStackScreenProps<MainStackParamList, 'IndividualExercise'>;

const DAYS: DayOfWeek[] = [
  'SUNDAY',
  'MONDAY',
  'TUESDAY',
  'WEDNESDAY',
  'THURSDAY',
  'FRIDAY',
  'SATURDAY',
];

function Counter({
  label,
  value,
  minimum,
  maximum,
  onChange,
}: {
  label: string;
  value: number;
  minimum: number;
  maximum: number;
  onChange: (value: number) => void;
}) {
  const { colors } = useTheme();

  return (
    <View style={styles.counterRow}>
      <Text style={[styles.counterLabel, { color: colors.text }]}>{label}</Text>
      <View style={styles.counterControls}>
        <Pressable
          accessibilityLabel={`Reduce ${label.toLowerCase()}`}
          accessibilityRole="button"
          disabled={value <= minimum}
          onPress={() => onChange(Math.max(minimum, value - 1))}
          style={[
            styles.counterButton,
            { backgroundColor: colors.primarySoft },
            value <= minimum ? styles.disabled : null,
          ]}
        >
          <Text style={[styles.counterSymbol, { color: colors.primary }]}>
            -
          </Text>
        </Pressable>
        <Text style={[styles.counterValue, { color: colors.text }]}>
          {value}
        </Text>
        <Pressable
          accessibilityLabel={`Increase ${label.toLowerCase()}`}
          accessibilityRole="button"
          disabled={value >= maximum}
          onPress={() => onChange(Math.min(maximum, value + 1))}
          style={[
            styles.counterButton,
            { backgroundColor: colors.primarySoft },
            value >= maximum ? styles.disabled : null,
          ]}
        >
          <Text style={[styles.counterSymbol, { color: colors.primary }]}>
            +
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

export function IndividualExerciseScreen({ navigation, route }: Props) {
  const { colors } = useTheme();
  const { exercise } = route.params;
  const [sets, setSets] = useState(3);
  const [repetitions, setRepetitions] = useState(10);
  const [session, setSession] = useState<WorkoutSession>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string>();

  const target = session?.results[0];
  const activeSets = target?.plannedSets ?? sets;
  const activeRepetitions = target?.plannedRepetitions ?? repetitions;
  const estimatedCalories = Math.max(
    1,
    Math.round(
      exercise.estimatedCaloriesPer10Minutes *
        ((activeSets * activeRepetitions * 3) / 600),
    ),
  );
  const workout = useMemo<WorkoutDay>(
    () => ({
      day: DAYS[new Date().getDay()],
      title: `${exercise.name} practice`,
      estimatedMinutes: Math.max(
        1,
        Math.ceil(
          (20 +
            activeSets * activeRepetitions * 3 +
            Math.max(0, activeSets - 1) * RECOVERY_SECONDS) /
            60,
        ),
      ),
      estimatedCalories,
      exercises: [
        {
          id: `individual-${exercise.id}`,
          exercise,
          sets: activeSets,
          targetRepetitions: activeRepetitions,
          restSeconds: RECOVERY_SECONDS,
          order: 1,
          cameraSupported: exercise.cameraSupported,
          estimatedCalories,
        },
      ],
    }),
    [activeRepetitions, activeSets, estimatedCalories, exercise],
  );

  async function begin() {
    setLoading(true);
    setError(undefined);

    try {
      const prepared = await workoutApi.prepareIndividualSession(
        exercise.id,
        sets,
        repetitions,
      );
      setSession(await workoutApi.startSession(prepared.id));
    } catch (caught) {
      const message = apiErrorMessage(
        caught,
        'GymBro could not prepare this exercise. Try again.',
      );
      setError(message);
      Alert.alert('Could not start exercise', message);
    } finally {
      setLoading(false);
    }
  }

  async function complete(
    results: ExerciseCompletion[],
    elapsedSeconds: number,
  ) {
    if (!session) return;
    setLoading(true);
    setError(undefined);

    try {
      setSession(
        await workoutApi.completeSession(session.id, results, elapsedSeconds),
      );
    } catch (caught) {
      const message = apiErrorMessage(caught);
      setError(message);
      Alert.alert('Could not complete exercise', message);
    } finally {
      setLoading(false);
    }
  }

  async function saveAndExit(checkpoint: WorkoutProgressCheckpoint) {
    if (!session) return;
    setSession(await workoutApi.pauseSession(session.id, checkpoint));
  }

  function endEarly(elapsedSeconds: number) {
    if (!session) return;
    Alert.alert(
      'End this exercise?',
      'The session will end now. Completed calories are recorded only when the exercise is completed.',
      [
        { text: 'Keep exercising', style: 'cancel' },
        {
          text: 'End exercise',
          style: 'destructive',
          onPress: async () => {
            setLoading(true);
            try {
              setSession(
                await workoutApi.skipSession(
                  session.id,
                  elapsedSeconds,
                  'Individual exercise ended early',
                ),
              );
            } catch (caught) {
              Alert.alert('Could not end exercise', apiErrorMessage(caught));
            } finally {
              setLoading(false);
            }
          },
        },
      ],
    );
  }

  if (session?.status === 'IN_PROGRESS') {
    return (
      <GuidedWorkoutRunner
        workout={workout}
        session={session}
        loading={loading}
        onComplete={complete}
        onSaveAndExit={saveAndExit}
        onSkip={endEarly}
      />
    );
  }

  if (session?.status === 'COMPLETED') {
    return (
      <Screen>
        <View style={styles.completeContent}>
          <View
            style={[
              styles.completeIcon,
              { backgroundColor: colors.primarySoft },
            ]}
          >
            <AppIcon name="circleCheck" color={colors.primary} size={54} />
          </View>
          <Text style={[styles.completeTitle, { color: colors.text }]}>
            Exercise logged
          </Text>
          <Text style={[styles.completeCopy, { color: colors.muted }]}>
            {exercise.name} is complete. Your{' '}
            {Math.round(session.caloriesBurned)} kcal now counts towards today
            and this week's activity.
          </Text>
          <PrimaryButton
            label="Back to exercises"
            onPress={() => navigation.navigate('Tabs')}
          />
        </View>
      </Screen>
    );
  }

  return (
    <Screen scroll>
      <Text style={[styles.eyebrow, { color: colors.primary }]}>
        QUICK SESSION
      </Text>
      <Text style={[styles.title, { color: colors.text }]}>
        {exercise.name}
      </Text>
      <Text style={[styles.subtitle, { color: colors.muted }]}>
        Train this movement outside your weekly plan. It will still appear in
        your history and calorie insights.
      </Text>

      <Card>
        <Counter
          label="Sets"
          value={sets}
          minimum={1}
          maximum={10}
          onChange={setSets}
        />
        <View style={[styles.divider, { backgroundColor: colors.border }]} />
        <Counter
          label="Reps per set"
          value={repetitions}
          minimum={1}
          maximum={50}
          onChange={setRepetitions}
        />
      </Card>

      <View style={styles.metrics}>
        <Card style={styles.metricCard}>
          <AppIcon name="clock" color={colors.primary} />
          <Text style={[styles.metricValue, { color: colors.text }]}>
            {workout.estimatedMinutes} min
          </Text>
          <Text style={[styles.metricLabel, { color: colors.muted }]}>
            estimated
          </Text>
        </Card>
        <Card style={styles.metricCard}>
          <AppIcon name="fire" color={colors.primary} />
          <Text style={[styles.metricValue, { color: colors.text }]}>
            ~{estimatedCalories}
          </Text>
          <Text style={[styles.metricLabel, { color: colors.muted }]}>
            kcal for {activeSets} x {activeRepetitions} reps
          </Text>
        </Card>
      </View>

      {exercise.cameraSupported ? (
        <StatusNotice message="GymBro opens Vision Coach after the 15-second spoken demonstration. You can skip the introduction or continue with the animation if camera coaching is unavailable." />
      ) : null}
      <StatusNotice message={error} tone="error" />
      <PrimaryButton
        label={
          exercise.cameraSupported
            ? 'Start exercise with Vision'
            : 'Start exercise'
        }
        loading={loading}
        loadingLabel="Preparing session"
        onPress={begin}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  eyebrow: {
    fontFamily: fonts.body,
    fontSize: 11,
    fontWeight: '900',
    letterSpacing: 1.5,
  },
  title: { fontFamily: fonts.display, fontSize: 39, lineHeight: 43 },
  subtitle: { fontFamily: fonts.body, fontSize: 15, lineHeight: 22 },
  counterRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  counterLabel: { fontFamily: fonts.body, fontSize: 15, fontWeight: '800' },
  counterControls: { alignItems: 'center', flexDirection: 'row', gap: 15 },
  counterButton: {
    alignItems: 'center',
    borderRadius: 18,
    height: 42,
    justifyContent: 'center',
    width: 42,
  },
  counterSymbol: {
    fontFamily: fonts.body,
    fontSize: 24,
    fontWeight: '800',
    lineHeight: 27,
  },
  counterValue: {
    fontFamily: fonts.displaySemibold,
    fontSize: 25,
    minWidth: 34,
    textAlign: 'center',
  },
  divider: { height: 1, marginVertical: 18 },
  disabled: { opacity: 0.4 },
  metrics: { flexDirection: 'row', gap: 12 },
  metricCard: { alignItems: 'center', flex: 1 },
  metricValue: {
    fontFamily: fonts.displaySemibold,
    fontSize: 24,
    marginTop: 8,
  },
  metricLabel: {
    fontFamily: fonts.body,
    fontSize: 11,
    fontWeight: '700',
    marginTop: 2,
  },
  completeContent: { flex: 1, justifyContent: 'center' },
  completeIcon: {
    alignItems: 'center',
    alignSelf: 'center',
    borderRadius: 42,
    height: 84,
    justifyContent: 'center',
    width: 84,
  },
  completeTitle: {
    fontFamily: fonts.displaySemibold,
    fontSize: 32,
    marginTop: 22,
    textAlign: 'center',
  },
  completeCopy: {
    fontFamily: fonts.body,
    fontSize: 15,
    lineHeight: 23,
    marginBottom: 28,
    marginTop: 9,
    textAlign: 'center',
  },
});
