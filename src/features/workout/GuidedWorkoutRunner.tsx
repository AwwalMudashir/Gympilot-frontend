import {
  useIsFocused,
  useNavigation,
  usePreventRemove,
} from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import { AppIcon } from '../../components/AppIcon';
import { Card } from '../../components/Card';
import { PrimaryButton } from '../../components/PrimaryButton';
import { Screen } from '../../components/Screen';
import type { MainStackParamList } from '../../navigation/types';
import { apiErrorMessage } from '../../services/http';
import { useVisionWorkoutStore } from '../../store/visionWorkoutStore';
import { useTheme } from '../../theme/ThemeProvider';
import { fonts } from '../../theme/typography';
import type {
  ExerciseCompletion,
  WorkoutDay,
  WorkoutPhase,
  WorkoutProgressCheckpoint,
  WorkoutSession,
} from '../../types/workout';
import { ExerciseDemonstration } from './ExerciseDemonstration';
import { estimatedWorkoutCalories } from './workoutCalories';
import {
  createWorkoutCheckpoint,
  restoredWorkoutProgress,
  type ExerciseProgress,
} from './workoutProgress';
import {
  configureVoiceCoach,
  speakCoachCue,
  speakCoachCueAndWait,
  stopCoachVoice,
} from './voiceCoach';
import { useKeepAwake } from './useKeepAwake';
import {
  formatTimer,
  RECOVERY_SECONDS,
  WARM_UP_SECONDS,
  workoutMinimumSeconds,
} from './workoutTiming';

type Props = {
  workout: WorkoutDay;
  session: WorkoutSession;
  loading: boolean;
  onComplete: (
    results: ExerciseCompletion[],
    elapsedSeconds: number,
  ) => Promise<void>;
  onSaveAndExit: (checkpoint: WorkoutProgressCheckpoint) => Promise<void>;
  onSkip: (elapsedSeconds: number) => void;
};

const DEMONSTRATION_SECONDS = 8;
const VISION_INTRO_SECONDS = 15;
const COUNTDOWN_SECONDS = 3;

export function GuidedWorkoutRunner({
  workout,
  session,
  loading,
  onComplete,
  onSaveAndExit,
  onSkip,
}: Props) {
  useKeepAwake();
  const { colors } = useTheme();
  const navigation =
    useNavigation<NativeStackNavigationProp<MainStackParamList>>();
  const isFocused = useIsFocused();
  // activeSince is status metadata. Wall-clock time outside the app must not
  // become active exercise time when an unfinished session is reopened.
  const initialElapsed = Math.max(0, session.elapsedSeconds ?? 0);
  const initialExerciseIndex = Math.min(
    Math.max(0, session.currentExerciseIndex ?? 0),
    workout.exercises.length - 1,
  );
  const initialPhase = session.currentPhase ?? 'WARM_UP';
  const [phase, setPhase] = useState<WorkoutPhase>(initialPhase);
  const [phaseRemaining, setPhaseRemaining] = useState(
    initialPhase === 'WARM_UP'
      ? Math.min(
          session.phaseRemainingSeconds ?? WARM_UP_SECONDS,
          WARM_UP_SECONDS,
        )
      : session.phaseRemainingSeconds ?? WARM_UP_SECONDS,
  );
  const [elapsedSeconds, setElapsedSeconds] = useState(initialElapsed);
  const [exerciseIndex, setExerciseIndex] = useState(initialExerciseIndex);
  const [setNumber, setSetNumber] = useState(
    Math.max(1, session.currentSetNumber ?? 1),
  );
  const [paused, setPaused] = useState(false);
  const [progress, setProgress] = useState<ExerciseProgress>(() =>
    restoredWorkoutProgress(session),
  );
  const [voiceEnabled, setVoiceEnabled] = useState(true);
  const [voiceAvailable, setVoiceAvailable] = useState(true);
  const [allowExit, setAllowExit] = useState(false);
  const [savingExit, setSavingExit] = useState(false);
  const [cameraAttemptedKey, setCameraAttemptedKey] = useState<string>();
  const [repPromptVisible, setRepPromptVisible] = useState(false);
  const [manualRepetitions, setManualRepetitions] = useState('0');

  const exercise = workout.exercises[exerciseIndex];
  const visionResultKey = `${session.id}:${exercise.exercise.id}:${setNumber}`;
  const visionSetResult = useVisionWorkoutStore(
    state => state.completedSets[visionResultKey],
  );
  const clearVisionSetResult = useVisionWorkoutStore(state => state.clear);
  const animationOnly = useVisionWorkoutStore(
    state => state.animationOnlySessions[session.id] ?? false,
  );
  const cameraRepetitions = useVisionWorkoutStore(
    state => state.cameraProgress[visionResultKey] ?? 0,
  );
  const allowCamera = useVisionWorkoutStore(state => state.allowCamera);
  const saveCameraProgress = useVisionWorkoutStore(
    state => state.saveCameraProgress,
  );
  const cameraTimerPaused = useVisionWorkoutStore(
    state => state.pausedTimers[session.id] ?? false,
  );
  const visionExerciseCode =
    exercise.exercise.code === 'BODYWEIGHT_SQUAT' ||
    exercise.exercise.code === 'BICEP_CURL'
      ? exercise.exercise.code
      : undefined;
  const isVisionExercise =
    exercise.cameraSupported && visionExerciseCode !== undefined;
  const requiredSeconds = useMemo(
    () =>
      workoutMinimumSeconds({
        ...workout,
        exercises: workout.exercises.filter(
          item => !progress[item.exercise.id]?.skipped,
        ),
      }),
    [progress, workout],
  );
  const completionRemaining = Math.max(0, requiredSeconds - elapsedSeconds);
  const workoutProgress = Math.min(
    100,
    Math.round((elapsedSeconds / requiredSeconds) * 100),
  );
  const estimatedCaloriesBurned = useMemo(
    () =>
      estimatedWorkoutCalories(workout, progress, {
        exerciseId: exercise.exercise.id,
        setNumber,
        repetitionsInCurrentSet: cameraRepetitions,
      }),
    [cameraRepetitions, exercise.exercise.id, progress, setNumber, workout],
  );
  const workoutReadyToComplete =
    phase === 'COOLDOWN' && completionRemaining === 0;

  useEffect(() => {
    // Stop counting immediately while complete, save or end is in progress.
    // Timing resumes automatically if the request fails and loading clears.
    if (paused || loading || cameraTimerPaused || workoutReadyToComplete)
      return;

    const timer = setInterval(
      () => setElapsedSeconds(value => value + 1),
      1000,
    );
    return () => clearInterval(timer);
  }, [cameraTimerPaused, loading, paused, workoutReadyToComplete]);

  useEffect(() => {
    if (paused || phase === 'ACTIVE' || phase === 'COOLDOWN') return;

    const timer = setTimeout(() => {
      if (phaseRemaining > 1) {
        setPhaseRemaining(value => value - 1);
        return;
      }

      if (phase === 'WARM_UP') {
        setPhase('DEMO');
        setPhaseRemaining(
          isVisionExercise ? VISION_INTRO_SECONDS : DEMONSTRATION_SECONDS,
        );
      } else if (phase === 'DEMO' && isVisionExercise) {
        // Keep the illustration visible for fifteen seconds before opening
        // camera coaching automatically.
        setPhase('ACTIVE');
        setPhaseRemaining(0);
      } else if (phase === 'DEMO') {
        setPhase('COUNTDOWN');
        setPhaseRemaining(COUNTDOWN_SECONDS);
      } else if (phase === 'COUNTDOWN') {
        setPhase('ACTIVE');
        setPhaseRemaining(0);
      } else if (phase === 'REST' && isVisionExercise) {
        setPhase('DEMO');
        setPhaseRemaining(VISION_INTRO_SECONDS);
      } else if (phase === 'REST') {
        setPhase('COUNTDOWN');
        setPhaseRemaining(COUNTDOWN_SECONDS);
      }
    }, 1000);

    return () => clearTimeout(timer);
  }, [isVisionExercise, paused, phase, phaseRemaining]);

  useEffect(() => {
    if (
      !isFocused ||
      paused ||
      phase !== 'ACTIVE' ||
      !isVisionExercise ||
      animationOnly ||
      !visionExerciseCode ||
      visionSetResult ||
      cameraAttemptedKey === visionResultKey
    ) {
      return;
    }

    setCameraAttemptedKey(visionResultKey);
    navigation.navigate('WorkoutCamera', {
      workoutSessionId: session.id,
      exerciseId: exercise.exercise.id,
      exerciseCode: visionExerciseCode,
      exerciseName: exercise.exercise.name,
      targetRepetitions: exercise.targetRepetitions,
      plannedSets: exercise.sets,
      estimatedCalories: exercise.estimatedCalories,
      initialRepetitions: 0,
      elapsedSecondsAtOpen: elapsedSeconds,
      setNumber,
      resultKey: visionResultKey,
    });
  }, [
    animationOnly,
    cameraAttemptedKey,
    exercise.exercise.id,
    exercise.exercise.name,
    exercise.estimatedCalories,
    exercise.sets,
    exercise.targetRepetitions,
    elapsedSeconds,
    isFocused,
    isVisionExercise,
    navigation,
    paused,
    phase,
    session.id,
    setNumber,
    visionExerciseCode,
    visionResultKey,
    visionSetResult,
  ]);

  useEffect(() => {
    configureVoiceCoach();
    return () => {
      stopCoachVoice().catch(() => undefined);
    };
  }, []);

  useEffect(() => {
    if (!voiceEnabled || paused || !isFocused) {
      stopCoachVoice().catch(() => undefined);
      return;
    }

    let cue: string | undefined;
    if (phase === 'WARM_UP') {
      cue = `Warm up for ${WARM_UP_SECONDS} seconds. Start with light marching, arm circles, and controlled mobility.`;
    } else if (phase === 'DEMO' && !isVisionExercise) {
      cue = `Watch the ${exercise.exercise.name} demonstration. ${exercise.exercise.instructions}`;
    } else if (phase === 'ACTIVE') {
      cue = `Set ${setNumber} of ${exercise.sets}. Complete ${exercise.targetRepetitions} controlled repetitions.`;
    } else if (phase === 'REST') {
      cue = `Set complete. Recover for ${RECOVERY_SECONDS} seconds.`;
    } else if (phase === 'COOLDOWN') {
      cue = 'All exercises are finished. Cool down and keep moving gently.';
    }

    if (!cue) return;
    speakCoachCue(cue).then(available => {
      if (!available) {
        setVoiceAvailable(false);
        setVoiceEnabled(false);
      }
    });
  }, [
    exercise.exercise.instructions,
    exercise.exercise.name,
    exercise.sets,
    exercise.targetRepetitions,
    isFocused,
    paused,
    phase,
    setNumber,
    voiceEnabled,
    isVisionExercise,
  ]);

  useEffect(() => {
    if (
      phase !== 'DEMO' ||
      !isVisionExercise ||
      !voiceEnabled ||
      paused ||
      !isFocused
    ) {
      return;
    }

    let cancelled = false;
    const cue = `Watch the ${exercise.exercise.name}. ${exercise.exercise.instructions}`;

    speakCoachCueAndWait(cue, VISION_INTRO_SECONDS * 1000).then(available => {
      if (cancelled) return;

      if (!available) {
        setVoiceAvailable(false);
        setVoiceEnabled(false);
        return;
      }

      // Keep the demonstration visible for the full 15 seconds. The phase
      // countdown opens the camera; this promise only tracks voice support.
    });

    return () => {
      cancelled = true;
    };
  }, [
    exercise.exercise.instructions,
    exercise.exercise.name,
    isFocused,
    isVisionExercise,
    paused,
    phase,
    voiceEnabled,
  ]);

  useEffect(() => {
    if (
      !voiceEnabled ||
      paused ||
      !isFocused ||
      phase !== 'COUNTDOWN' ||
      phaseRemaining < 1
    ) {
      return;
    }

    speakCoachCue(String(phaseRemaining)).then(available => {
      if (!available) {
        setVoiceAvailable(false);
        setVoiceEnabled(false);
      }
    });
  }, [isFocused, paused, phase, phaseRemaining, voiceEnabled]);

  useEffect(() => {
    if (!visionSetResult) return;

    clearVisionSetResult(visionResultKey);
    setProgress(current => {
      const existing = current[exercise.exercise.id];

      return {
        ...current,
        [exercise.exercise.id]: {
          completedSets: Math.max(existing?.completedSets ?? 0, setNumber),
          completedRepetitions: Math.max(
            existing?.completedRepetitions ?? 0,
            Math.min(exercise.targetRepetitions, visionSetResult.repetitions),
          ),
          skipped: false,
        },
      };
    });

    if (setNumber < exercise.sets) {
      setSetNumber(value => value + 1);
      setPhase('REST');
      setPhaseRemaining(RECOVERY_SECONDS);
    } else if (exerciseIndex < workout.exercises.length - 1) {
      setExerciseIndex(value => value + 1);
      setSetNumber(1);
      setPhase('DEMO');
      setPhaseRemaining(DEMONSTRATION_SECONDS);
    } else {
      setPhase('COOLDOWN');
      setPhaseRemaining(0);
    }
  }, [
    clearVisionSetResult,
    exercise.exercise.id,
    exercise.sets,
    exercise.targetRepetitions,
    exerciseIndex,
    setNumber,
    visionResultKey,
    visionSetResult,
    workout.exercises.length,
  ]);

  const checkpoint = useMemo(
    () =>
      createWorkoutCheckpoint(workout, progress, {
        exerciseIndex,
        setNumber,
        phase,
        phaseRemaining,
        elapsedSeconds,
      }),
    [
      elapsedSeconds,
      exerciseIndex,
      phase,
      phaseRemaining,
      progress,
      setNumber,
      workout,
    ],
  );
  const completionResults: ExerciseCompletion[] = checkpoint.results;

  usePreventRemove(!allowExit, ({ data }) => {
    if (savingExit) {
      return;
    }

    Alert.alert(
      'Pause and leave workout?',
      'Leaving will pause this workout. Your completed sets and current exercise will be saved so you can continue from the same place later.',
      [
        { text: 'Keep training', style: 'cancel' },
        {
          text: 'Save and leave',
          onPress: async () => {
            setPaused(true);
            setSavingExit(true);

            try {
              await onSaveAndExit(checkpoint);
              setAllowExit(true);
              requestAnimationFrame(() => navigation.dispatch(data.action));
            } catch (caught) {
              setPaused(false);
              setSavingExit(false);
              Alert.alert(
                'Progress not saved',
                apiErrorMessage(
                  caught,
                  'GymBro could not save your position. Stay on this screen and try again.',
                ),
              );
            }
          },
        },
      ],
    );
  });

  function finishCurrentSet(completedRepetitions = exercise.targetRepetitions) {
    setProgress(current => {
      const existing = current[exercise.exercise.id];

      return {
        ...current,
        [exercise.exercise.id]: {
          completedSets: Math.max(existing?.completedSets ?? 0, setNumber),
          completedRepetitions: Math.max(
            existing?.completedRepetitions ?? 0,
            Math.min(exercise.targetRepetitions, completedRepetitions),
          ),
          skipped: false,
        },
      };
    });

    if (setNumber < exercise.sets) {
      setSetNumber(value => value + 1);
      setPhase('REST');
      setPhaseRemaining(RECOVERY_SECONDS);
      return;
    }

    moveToNextExercise();
  }

  function openCameraRepPrompt() {
    setManualRepetitions('0');
    setPaused(true);
    setRepPromptVisible(true);
  }

  function closeCameraRepPrompt() {
    setRepPromptVisible(false);
    setPaused(false);
  }

  function resumeCameraCoach() {
    if (!visionExerciseCode) return;

    const additionalRepetitions = Number.parseInt(manualRepetitions, 10);
    const remainingRepetitions = Math.max(
      0,
      exercise.targetRepetitions - cameraRepetitions,
    );

    if (
      Number.isNaN(additionalRepetitions) ||
      additionalRepetitions < 0 ||
      additionalRepetitions > remainingRepetitions
    ) {
      Alert.alert(
        'Check the repetition count',
        `Enter a number from 0 to ${remainingRepetitions}.`,
      );
      return;
    }

    const completedRepetitions = Math.min(
      exercise.targetRepetitions,
      cameraRepetitions + additionalRepetitions,
    );

    saveCameraProgress(visionResultKey, completedRepetitions);
    setRepPromptVisible(false);
    setPaused(false);

    if (completedRepetitions >= exercise.targetRepetitions) {
      finishCurrentSet(completedRepetitions);
      return;
    }

    allowCamera(session.id);
    setCameraAttemptedKey(visionResultKey);
    navigation.navigate('WorkoutCamera', {
      workoutSessionId: session.id,
      exerciseId: exercise.exercise.id,
      exerciseCode: visionExerciseCode,
      exerciseName: exercise.exercise.name,
      targetRepetitions: exercise.targetRepetitions,
      plannedSets: exercise.sets,
      estimatedCalories: exercise.estimatedCalories,
      initialRepetitions: completedRepetitions,
      elapsedSecondsAtOpen: elapsedSeconds,
      setNumber,
      resultKey: visionResultKey,
    });
  }

  function moveToNextExercise() {
    if (exerciseIndex < workout.exercises.length - 1) {
      const nextExercise = workout.exercises[exerciseIndex + 1];
      const nextUsesVision =
        nextExercise.cameraSupported &&
        (nextExercise.exercise.code === 'BODYWEIGHT_SQUAT' ||
          nextExercise.exercise.code === 'BICEP_CURL');

      setExerciseIndex(value => value + 1);
      setSetNumber(1);
      setPhase('DEMO');
      setPhaseRemaining(
        nextUsesVision ? VISION_INTRO_SECONDS : DEMONSTRATION_SECONDS,
      );
      return;
    }

    setPhase('COOLDOWN');
    setPhaseRemaining(0);
  }

  function confirmSkipExercise() {
    Alert.alert(
      `Skip ${exercise.exercise.name}?`,
      'Only this exercise will be skipped. Any sets you already completed will be recorded, and the workout will continue with the next exercise.',
      [
        { text: 'Keep exercising', style: 'cancel' },
        {
          text: 'Skip exercise',
          style: 'destructive',
          onPress: () => {
            setProgress(current => {
              const existing = current[exercise.exercise.id];

              return {
                ...current,
                [exercise.exercise.id]: {
                  completedSets: existing?.completedSets ?? 0,
                  completedRepetitions: existing?.completedRepetitions ?? 0,
                  skipped: true,
                },
              };
            });
            moveToNextExercise();
          },
        },
      ],
    );
  }

  function phaseTitle() {
    if (phase === 'WARM_UP') return 'Warm up';
    if (phase === 'DEMO') return 'Watch the movement';
    if (phase === 'COUNTDOWN') return 'Get ready';
    if (phase === 'REST') return 'Recover';
    if (phase === 'COOLDOWN') return 'Session check';
    return exercise.exercise.name;
  }

  function skipWarmUp() {
    stopCoachVoice().catch(() => undefined);
    setPhase('DEMO');
    setPhaseRemaining(
      isVisionExercise ? VISION_INTRO_SECONDS : DEMONSTRATION_SECONDS,
    );
  }

  function skipVisionIntroduction() {
    stopCoachVoice().catch(() => undefined);
    setPhase('ACTIVE');
    setPhaseRemaining(0);
  }

  function toggleVoice() {
    setVoiceAvailable(true);
    setVoiceEnabled(value => {
      if (value) stopCoachVoice().catch(() => undefined);
      return !value;
    });
  }

  return (
    <Screen scroll>
      <View style={styles.topRow}>
        <View style={styles.flex}>
          <Text style={[styles.eyebrow, { color: colors.primary }]}>
            LIVE WORKOUT
          </Text>
          <Text style={[styles.sessionTitle, { color: colors.text }]}>
            {workout.title}
          </Text>
        </View>

        <View style={styles.controls}>
          <Pressable
            accessibilityLabel={
              voiceEnabled
                ? 'Turn voice coaching off'
                : 'Turn voice coaching on'
            }
            accessibilityRole="button"
            onPress={toggleVoice}
            style={[
              styles.controlButton,
              { backgroundColor: colors.primarySoft },
            ]}
          >
            <AppIcon
              name={voiceEnabled ? 'volume' : 'volumeOff'}
              color={colors.primary}
              size={16}
            />
          </Pressable>

          <Pressable
            accessibilityLabel={paused ? 'Resume workout' : 'Pause workout'}
            accessibilityRole="button"
            onPress={() => setPaused(value => !value)}
            style={[
              styles.pauseControl,
              {
                backgroundColor: paused ? colors.primary : colors.primarySoft,
              },
            ]}
          >
            <AppIcon
              name={paused ? 'play' : 'pause'}
              color={paused ? colors.textOnPrimary : colors.primary}
              size={16}
            />
            <Text
              style={[
                styles.pauseControlText,
                { color: paused ? colors.textOnPrimary : colors.primary },
              ]}
            >
              {paused ? 'Resume' : 'Pause'}
            </Text>
          </Pressable>
        </View>
      </View>

      <View style={styles.timerRow}>
        <View>
          <Text style={[styles.timerLabel, { color: colors.muted }]}>
            ELAPSED
          </Text>
          <Text style={[styles.timer, { color: colors.text }]}>
            {formatTimer(elapsedSeconds)}
          </Text>
        </View>

        <View style={styles.sessionStats}>
          <Text style={[styles.exerciseCount, { color: colors.muted }]}>
            Exercise {exerciseIndex + 1}/{workout.exercises.length}
          </Text>
          <View style={styles.calorieProgress}>
            <AppIcon name="fire" color={colors.primary} size={12} />
            <Text
              style={[styles.calorieProgressText, { color: colors.primary }]}
            >
              ~{estimatedCaloriesBurned.toFixed(1)} kcal
            </Text>
          </View>
        </View>
      </View>

      <View style={[styles.progressTrack, { backgroundColor: colors.border }]}>
        <View
          style={[
            styles.progressFill,
            { backgroundColor: colors.primary, width: `${workoutProgress}%` },
          ]}
        />
      </View>

      {paused ? (
        <View
          style={[
            styles.pausedBanner,
            {
              backgroundColor: colors.primarySoft,
              borderColor: `${colors.primary}35`,
            },
          ]}
        >
          <View
            style={[styles.pausedIcon, { backgroundColor: colors.primary }]}
          >
            <AppIcon name="pause" color={colors.textOnPrimary} size={14} />
          </View>
          <View style={styles.flex}>
            <Text style={[styles.pausedTitle, { color: colors.text }]}>
              Workout paused
            </Text>
            <Text style={[styles.pausedCaption, { color: colors.muted }]}>
              Timers and set actions are frozen until you resume.
            </Text>
          </View>
        </View>
      ) : null}

      <Card style={styles.stageCard}>
        <Text style={[styles.phaseTitle, { color: colors.text }]}>
          {phaseTitle()}
        </Text>

        {phase === 'WARM_UP' ? (
          <>
            <View
              style={[styles.heroIcon, { backgroundColor: colors.primarySoft }]}
            >
              <AppIcon name="cardio" color={colors.primary} size={70} />
            </View>
            <Text style={[styles.largeTimer, { color: colors.primary }]}>
              {formatTimer(phaseRemaining)}
            </Text>
            <Text style={[styles.guidance, { color: colors.muted }]}>
              Raise your temperature with light marching, arm circles and
              controlled mobility.
            </Text>
            <PrimaryButton
              label="Skip warm-up"
              variant="secondary"
              disabled={paused || savingExit}
              onPress={skipWarmUp}
            />
          </>
        ) : null}

        {phase === 'DEMO' ? (
          <>
            <ExerciseDemonstration
              exercise={exercise.exercise}
              paused={paused}
            />
            <Text style={[styles.exerciseName, { color: colors.text }]}>
              {exercise.exercise.name}
            </Text>
            <Text style={[styles.guidance, { color: colors.muted }]}>
              {exercise.exercise.instructions}
            </Text>
            <Text style={[styles.demoCountdown, { color: colors.primary }]}>
              {isVisionExercise
                ? `Voice introduction · up to ${phaseRemaining}s`
                : `Starting in ${phaseRemaining}s`}
            </Text>
            {isVisionExercise ? (
              <View style={styles.visionIntro}>
                <View
                  style={[
                    styles.visionBadge,
                    { backgroundColor: colors.primarySoft },
                  ]}
                >
                  <AppIcon name="camera" color={colors.primary} size={14} />
                  <Text style={[styles.visionText, { color: colors.primary }]}>
                    {animationOnly
                      ? 'Animation coaching selected'
                      : 'Camera coach opens automatically'}
                  </Text>
                </View>
                {!animationOnly ? (
                  <Text style={[styles.cameraNotice, { color: colors.muted }]}>
                    GymBro will open the camera as soon as the spoken guide
                    finishes. The camera opens after 15 seconds. You can skip
                    the introduction, switch cameras or return to the animation.
                  </Text>
                ) : null}
                <PrimaryButton
                  label={
                    animationOnly
                      ? 'Skip introduction'
                      : 'Skip intro and open camera'
                  }
                  variant="secondary"
                  disabled={paused || savingExit}
                  onPress={skipVisionIntroduction}
                />
              </View>
            ) : null}
          </>
        ) : null}

        {phase === 'COUNTDOWN' ? (
          <>
            <Text style={[styles.countdown, { color: colors.primary }]}>
              {phaseRemaining}
            </Text>
            <Text style={[styles.guidance, { color: colors.muted }]}>
              Set {setNumber} of {exercise.sets} · {exercise.targetRepetitions}{' '}
              reps
            </Text>
          </>
        ) : null}

        {phase === 'ACTIVE' ? (
          <>
            <ExerciseDemonstration
              exercise={exercise.exercise}
              paused={paused}
            />
            <Text style={[styles.setLabel, { color: colors.primary }]}>
              SET {setNumber} OF {exercise.sets}
            </Text>
            <Text style={[styles.repTarget, { color: colors.text }]}>
              {exercise.targetRepetitions} reps
            </Text>
            <Text style={[styles.guidance, { color: colors.muted }]}>
              {isVisionExercise
                ? animationOnly || cameraAttemptedKey === visionResultKey
                  ? 'Camera coaching has ended. Follow the animation for the rest of this set, then confirm when you finish every repetition.'
                  : 'Preparing camera coaching. You can switch cameras or return to this animation at any time.'
                : 'Move with control and keep your breathing steady. Mark the set only after completing the target reps.'}
            </Text>
            <PrimaryButton
              label={
                isVisionExercise &&
                !animationOnly &&
                cameraAttemptedKey !== visionResultKey
                  ? 'Opening camera coach'
                  : isVisionExercise
                  ? 'Set complete with animation'
                  : 'Set complete'
              }
              disabled={
                paused ||
                savingExit ||
                (isVisionExercise &&
                  !animationOnly &&
                  cameraAttemptedKey !== visionResultKey)
              }
              onPress={() => finishCurrentSet()}
            />
            {isVisionExercise &&
            (animationOnly || cameraAttemptedKey === visionResultKey) ? (
              <PrimaryButton
                label="Return to camera coach"
                variant="secondary"
                disabled={paused || savingExit}
                onPress={openCameraRepPrompt}
              />
            ) : null}
          </>
        ) : null}

        {phase === 'REST' ? (
          <>
            <Text style={[styles.largeTimer, { color: colors.primary }]}>
              {formatTimer(phaseRemaining)}
            </Text>
            <Text style={[styles.guidance, { color: colors.muted }]}>
              Breathe slowly, loosen the working muscles and prepare for set{' '}
              {setNumber}.
            </Text>
          </>
        ) : null}

        {phase === 'COOLDOWN' ? (
          <>
            <View
              style={[styles.heroIcon, { backgroundColor: colors.primarySoft }]}
            >
              <AppIcon name="circleCheck" color={colors.primary} size={70} />
            </View>
            <Text style={[styles.exerciseName, { color: colors.text }]}>
              All exercises finished
            </Text>
            <Text style={[styles.guidance, { color: colors.muted }]}>
              {completionRemaining > 0
                ? `Keep cooling down for ${formatTimer(
                    completionRemaining,
                  )}. Your plan's minimum safe session time has not finished yet.`
                : 'Your planned session time and every exercise are complete. Great work.'}
            </Text>
            <PrimaryButton
              label={
                completionRemaining > 0
                  ? `Complete in ${formatTimer(completionRemaining)}`
                  : 'Complete workout'
              }
              disabled={completionRemaining > 0}
              loading={loading}
              onPress={() => onComplete(completionResults, elapsedSeconds)}
            />
          </>
        ) : null}

        {phase !== 'WARM_UP' && phase !== 'COOLDOWN' ? (
          <View style={styles.skipExercise}>
            <Pressable
              accessibilityRole="button"
              disabled={paused || loading || savingExit}
              onPress={confirmSkipExercise}
              style={({ pressed }) => [
                styles.skipAction,
                {
                  backgroundColor: colors.surfaceRaised,
                  borderColor: colors.border,
                },
                pressed ? styles.actionPressed : null,
                paused || loading || savingExit ? styles.actionDisabled : null,
              ]}
            >
              <AppIcon name="chevron" color={colors.muted} size={12} />
              <View style={styles.flex}>
                <Text style={[styles.skipActionTitle, { color: colors.text }]}>
                  Skip this exercise
                </Text>
                <Text style={[styles.skipHint, { color: colors.muted }]}>
                  Continue with the next movement
                </Text>
              </View>
            </Pressable>
          </View>
        ) : null}
      </Card>

      {!voiceAvailable ? (
        <Text style={[styles.voiceNotice, { color: colors.warning }]}>
          Voice coaching is unavailable. Check that a text-to-speech voice is
          installed in your phone settings, then tap the muted speaker to retry.
        </Text>
      ) : null}

      <Pressable
        accessibilityRole="button"
        disabled={loading || savingExit}
        onPress={() => onSkip(elapsedSeconds)}
        style={({ pressed }) => [
          styles.endAction,
          {
            backgroundColor: `${colors.danger}0D`,
            borderColor: `${colors.danger}35`,
          },
          pressed ? styles.actionPressed : null,
          loading || savingExit ? styles.actionDisabled : null,
        ]}
      >
        <View
          style={[styles.endIcon, { backgroundColor: `${colors.danger}18` }]}
        >
          <AppIcon name="close" color={colors.danger} size={14} />
        </View>
        <View style={styles.flex}>
          <Text style={[styles.endTitle, { color: colors.danger }]}>
            End workout early
          </Text>
          <Text style={[styles.endCaption, { color: colors.muted }]}>
            Your completed exercise progress will still be recorded.
          </Text>
        </View>
      </Pressable>

      <Modal
        animationType="fade"
        onRequestClose={closeCameraRepPrompt}
        transparent
        visible={repPromptVisible}
      >
        <View style={styles.modalBackdrop}>
          <View style={[styles.repPrompt, { backgroundColor: colors.surface }]}>
            <View
              style={[
                styles.repPromptIcon,
                { backgroundColor: colors.primarySoft },
              ]}
            >
              <AppIcon name="camera" color={colors.primary} size={22} />
            </View>
            <Text style={[styles.repPromptTitle, { color: colors.text }]}>
              Continue with camera coaching?
            </Text>
            <Text style={[styles.repPromptCopy, { color: colors.muted }]}>
              The workout timer is paused. GymBro previously counted{' '}
              {cameraRepetitions} {cameraRepetitions === 1 ? 'rep' : 'reps'}.
              How many additional reps did you complete while following the
              animation?
            </Text>
            <TextInput
              accessibilityLabel="Additional repetitions completed"
              keyboardType="number-pad"
              maxLength={2}
              onChangeText={value =>
                setManualRepetitions(value.replace(/[^0-9]/g, ''))
              }
              placeholder="0"
              placeholderTextColor={colors.muted}
              selectTextOnFocus
              style={[
                styles.repInput,
                {
                  backgroundColor: colors.surfaceRaised,
                  borderColor: colors.border,
                  color: colors.text,
                },
              ]}
              value={manualRepetitions}
            />
            <View style={styles.repPromptActions}>
              <PrimaryButton
                label="Keep using animation"
                variant="secondary"
                onPress={closeCameraRepPrompt}
              />
              <PrimaryButton
                label="Open camera coach"
                onPress={resumeCameraCoach}
              />
            </View>
          </View>
        </View>
      </Modal>
    </Screen>
  );
}

const styles = StyleSheet.create({
  topRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  eyebrow: {
    fontFamily: fonts.body,
    fontSize: 11,
    fontWeight: '900',
    letterSpacing: 1.5,
  },
  sessionTitle: { fontFamily: fonts.displaySemibold, fontSize: 28 },
  flex: { flex: 1 },
  controls: { flexDirection: 'row', gap: 10 },
  controlButton: {
    alignItems: 'center',
    borderRadius: 24,
    height: 46,
    justifyContent: 'center',
    width: 46,
  },
  pauseControl: {
    alignItems: 'center',
    borderRadius: 23,
    flexDirection: 'row',
    gap: 7,
    height: 46,
    justifyContent: 'center',
    paddingHorizontal: 15,
  },
  pauseControlText: {
    fontFamily: fonts.body,
    fontSize: 12,
    fontWeight: '900',
  },
  timerRow: {
    alignItems: 'flex-end',
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  timerLabel: {
    fontFamily: fonts.body,
    fontSize: 10,
    fontWeight: '900',
    letterSpacing: 1.2,
  },
  timer: { fontFamily: fonts.display, fontSize: 34 },
  exerciseCount: { fontFamily: fonts.body, fontSize: 13, fontWeight: '700' },
  sessionStats: { alignItems: 'flex-end', gap: 5 },
  calorieProgress: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 5,
  },
  calorieProgressText: {
    fontFamily: fonts.body,
    fontSize: 12,
    fontWeight: '900',
  },
  progressTrack: { borderRadius: 8, height: 7, overflow: 'hidden' },
  progressFill: { borderRadius: 8, height: '100%' },
  pausedBanner: {
    alignItems: 'center',
    borderRadius: 20,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 12,
    padding: 14,
  },
  pausedIcon: {
    alignItems: 'center',
    borderRadius: 14,
    height: 40,
    justifyContent: 'center',
    width: 40,
  },
  pausedTitle: {
    fontFamily: fonts.displaySemibold,
    fontSize: 18,
  },
  pausedCaption: {
    fontFamily: fonts.body,
    fontSize: 11,
    lineHeight: 16,
    marginTop: 1,
  },
  stageCard: { alignItems: 'center', gap: 15, paddingVertical: 26 },
  phaseTitle: {
    alignSelf: 'stretch',
    fontFamily: fonts.displaySemibold,
    fontSize: 25,
    textAlign: 'center',
  },
  heroIcon: {
    alignItems: 'center',
    borderRadius: 80,
    height: 150,
    justifyContent: 'center',
    width: 150,
  },
  largeTimer: { fontFamily: fonts.display, fontSize: 58 },
  guidance: {
    fontFamily: fonts.body,
    fontSize: 15,
    lineHeight: 23,
    textAlign: 'center',
  },
  exerciseName: {
    fontFamily: fonts.displaySemibold,
    fontSize: 27,
    textAlign: 'center',
  },
  demoCountdown: { fontFamily: fonts.body, fontSize: 14, fontWeight: '900' },
  visionIntro: { alignItems: 'center', gap: 10, width: '100%' },
  visionBadge: {
    alignItems: 'center',
    borderRadius: 18,
    flexDirection: 'row',
    gap: 7,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  visionText: { fontFamily: fonts.body, fontSize: 12, fontWeight: '800' },
  cameraNotice: {
    fontFamily: fonts.body,
    fontSize: 12,
    lineHeight: 18,
    maxWidth: 460,
    textAlign: 'center',
  },
  countdown: { fontFamily: fonts.display, fontSize: 118, lineHeight: 128 },
  setLabel: {
    fontFamily: fonts.body,
    fontSize: 12,
    fontWeight: '900',
    letterSpacing: 1.3,
  },
  repTarget: { fontFamily: fonts.display, fontSize: 48 },
  voiceNotice: {
    fontFamily: fonts.body,
    fontSize: 13,
    fontWeight: '700',
    lineHeight: 19,
    textAlign: 'center',
  },
  skipExercise: { alignSelf: 'stretch', marginTop: 6 },
  skipAction: {
    alignItems: 'center',
    borderRadius: 18,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 11,
    paddingHorizontal: 15,
    paddingVertical: 13,
  },
  skipActionTitle: {
    fontFamily: fonts.body,
    fontSize: 13,
    fontWeight: '900',
  },
  skipHint: { fontFamily: fonts.body, fontSize: 11, marginTop: 2 },
  endAction: {
    alignItems: 'center',
    borderRadius: 20,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 12,
    padding: 15,
  },
  endIcon: {
    alignItems: 'center',
    borderRadius: 14,
    height: 40,
    justifyContent: 'center',
    width: 40,
  },
  endTitle: {
    fontFamily: fonts.body,
    fontSize: 14,
    fontWeight: '900',
  },
  endCaption: {
    fontFamily: fonts.body,
    fontSize: 11,
    lineHeight: 16,
    marginTop: 2,
  },
  modalBackdrop: {
    alignItems: 'center',
    backgroundColor: 'rgba(4, 10, 7, 0.72)',
    flex: 1,
    justifyContent: 'center',
    padding: 22,
  },
  repPrompt: {
    borderRadius: 26,
    gap: 16,
    maxWidth: 460,
    padding: 24,
    width: '100%',
  },
  repPromptIcon: {
    alignItems: 'center',
    borderRadius: 25,
    height: 50,
    justifyContent: 'center',
    width: 50,
  },
  repPromptTitle: {
    fontFamily: fonts.displaySemibold,
    fontSize: 25,
    lineHeight: 30,
  },
  repPromptCopy: {
    fontFamily: fonts.body,
    fontSize: 14,
    lineHeight: 21,
  },
  repInput: {
    borderRadius: 18,
    borderWidth: 1,
    fontFamily: fonts.displaySemibold,
    fontSize: 24,
    minHeight: 58,
    paddingHorizontal: 18,
    textAlign: 'center',
  },
  repPromptActions: { gap: 10 },
  actionPressed: { opacity: 0.78, transform: [{ scale: 0.99 }] },
  actionDisabled: { opacity: 0.48 },
});
