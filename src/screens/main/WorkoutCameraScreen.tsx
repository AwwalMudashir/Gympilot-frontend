import { usePreventRemove } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert,
  Linking,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {
  Camera,
  CommonResolutions,
  useCameraDevice,
  useCameraPermission,
  usePhotoOutput,
} from 'react-native-vision-camera';

import { AppIcon } from '../../components/AppIcon';
import { PrimaryButton } from '../../components/PrimaryButton';
import { Screen } from '../../components/Screen';
import { StatusNotice } from '../../components/StatusNotice';
import {
  speakCoachCue,
  stopCoachVoice,
} from '../../features/workout/voiceCoach';
import { PoseSkeletonOverlay } from '../../features/workout/PoseSkeletonOverlay';
import { useKeepAwake } from '../../features/workout/useKeepAwake';
import { formatTimer } from '../../features/workout/workoutTiming';
import { estimatedCaloriesForRepetitions } from '../../features/workout/workoutCalories';
import type { MainStackParamList } from '../../navigation/types';
import { apiErrorMessage } from '../../services/http';
import { visionApi, visionErrorMessage } from '../../services/visionApi';
import { useVisionWorkoutStore } from '../../store/visionWorkoutStore';
import { useTheme } from '../../theme/ThemeProvider';
import { fonts } from '../../theme/typography';
import type { VisionFrameResult, VisionSummary } from '../../types/vision';

type Props = NativeStackScreenProps<MainStackParamList, 'WorkoutCamera'>;
type CameraState = 'READY' | 'RUNNING' | 'PAUSED' | 'SAVING' | 'COMPLETE';
type CameraPosition = 'front' | 'back';

const FRAME_INTERVAL_MS = 180;
const CAMERA_START_TIMEOUT_MS = 12_000;

function wait(milliseconds: number) {
  return new Promise<void>(resolve => setTimeout(resolve, milliseconds));
}

function isCameraClosingError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return (
    message.includes('Camera is closed') ||
    message.includes('capture/closed') ||
    message.includes('session/closed')
  );
}

const PHASE_LABELS = {
  STANDING: 'Standing',
  DESCENDING: 'Descending',
  BOTTOM: 'Bottom',
  ASCENDING: 'Ascending',
  EXTENDED: 'Extended',
  CURLING: 'Curling',
  CONTRACTED: 'Contracted',
  LOWERING: 'Lowering',
} as const;

function formFlagLabel(flag: string) {
  if (flag === 'INSUFFICIENT_DEPTH') return 'Try a little more depth';
  if (flag === 'EXCESSIVE_FORWARD_LEAN') return 'Keep your chest lifted';
  if (flag === 'INCOMPLETE_RANGE') return 'Complete the full curl';
  if (flag === 'ELBOW_DRIFT') return 'Keep your elbow by your side';
  return flag.replaceAll('_', ' ').toLowerCase();
}

function visionScoreMessage(score: number) {
  if (score >= 90) return 'Excellent control and range of motion.';
  if (score >= 75) return 'Strong set with a few details to refine.';
  if (score >= 60) return 'Good effort. Review the feedback before continuing.';
  return 'Slow the movement down and focus on the form feedback.';
}

export function WorkoutCameraScreen({ navigation, route }: Props) {
  useKeepAwake();
  const { colors } = useTheme();
  const frontDevice = useCameraDevice('front');
  const backDevice = useCameraDevice('back');
  const [cameraPosition, setCameraPosition] = useState<CameraPosition>('front');
  const device =
    cameraPosition === 'front'
      ? frontDevice ?? backDevice
      : backDevice ?? frontDevice;
  const permission = useCameraPermission();
  const photoOutput = usePhotoOutput({
    targetResolution: CommonResolutions.VGA_4_3,
    containerFormat: 'jpeg',
    quality: 0.55,
    qualityPrioritization: 'speed',
  });
  const publishResult = useVisionWorkoutStore(state => state.publish);
  const saveCameraProgress = useVisionWorkoutStore(
    state => state.saveCameraProgress,
  );
  const preferAnimation = useVisionWorkoutStore(state => state.preferAnimation);
  const setWorkoutTimerPaused = useVisionWorkoutStore(
    state => state.setWorkoutTimerPaused,
  );

  const [cameraState, setCameraState] = useState<CameraState>('READY');
  const [elapsedSeconds, setElapsedSeconds] = useState(
    route.params.elapsedSecondsAtOpen,
  );
  const [cameraInitialized, setCameraInitialized] = useState(false);
  const [cameraRestartKey, setCameraRestartKey] = useState(0);
  const [cameraSwitching, setCameraSwitching] = useState(false);
  const [analysisSessionId, setAnalysisSessionId] = useState<string>();
  const [latestFrame, setLatestFrame] = useState<VisionFrameResult>();
  const [pendingSummary, setPendingSummary] = useState<VisionSummary>();
  const [savedSummary, setSavedSummary] = useState<VisionSummary>();
  const [error, setError] = useState<string>();
  const [startFailed, setStartFailed] = useState(false);
  const [allowCameraExit, setAllowCameraExit] = useState(false);
  const captureInFlight = useRef(false);
  const photoCaptureInFlight = useRef(false);
  const frameCaptureEnabled = useRef(false);
  const cameraInitializedRef = useRef(false);
  const cameraSwitchingRef = useRef(false);
  const mountedRef = useRef(true);
  const permissionRequestStarted = useRef(false);
  const autoStartAttempted = useRef(false);
  const analysisSessionRef = useRef<string | undefined>(undefined);
  const analysisFinishedRef = useRef(false);
  const lastSpokenRep = useRef(0);
  const spokenFlags = useRef(new Set<string>());
  const lastSpokenGuidance = useRef<string | undefined>(undefined);
  const calibrationSpoken = useRef(false);
  const autoFinishStarted = useRef(false);
  const completionNavigationStarted = useRef(false);
  const finishAndSaveRef = useRef<
    (frameResult?: VisionFrameResult, automatic?: boolean) => Promise<void>
  >(async () => undefined);

  const {
    workoutSessionId,
    exerciseId,
    exerciseCode,
    exerciseName,
    targetRepetitions,
    plannedSets,
    estimatedCalories,
    initialRepetitions = 0,
    setNumber,
    resultKey,
  } = route.params;
  const cameraTargetRepetitions = Math.max(
    1,
    targetRepetitions - initialRepetitions,
  );

  useEffect(() => {
    analysisSessionRef.current = analysisSessionId;
  }, [analysisSessionId]);

  useEffect(() => {
    if (cameraState !== 'RUNNING') return;

    const timer = setInterval(
      () => setElapsedSeconds(current => current + 1),
      1000,
    );

    return () => clearInterval(timer);
  }, [cameraState]);

  useEffect(() => {
    setWorkoutTimerPaused(
      workoutSessionId,
      cameraState === 'PAUSED' ||
        cameraState === 'SAVING' ||
        cameraState === 'COMPLETE',
    );

    return () => setWorkoutTimerPaused(workoutSessionId, false);
  }, [cameraState, setWorkoutTimerPaused, workoutSessionId]);

  useEffect(() => {
    if (
      permission.hasPermission ||
      !permission.canRequestPermission ||
      permissionRequestStarted.current
    ) {
      return;
    }

    permissionRequestStarted.current = true;
    permission.requestPermission().catch(() => undefined);
  }, [permission]);

  useEffect(() => {
    mountedRef.current = true;

    return () => {
      mountedRef.current = false;
      frameCaptureEnabled.current = false;
      cameraInitializedRef.current = false;
      stopCoachVoice().catch(() => undefined);
      const sessionId = analysisSessionRef.current;
      if (sessionId && !analysisFinishedRef.current) {
        visionApi.cancelSession(exerciseCode, sessionId).catch(() => undefined);
      }
    };
  }, [exerciseCode]);

  const waitForPhotoCapture = useCallback(async () => {
    const deadline = Date.now() + 3_000;

    while (photoCaptureInFlight.current && Date.now() < deadline) {
      await wait(40);
    }
  }, []);

  const analyseNextFrame = useCallback(async () => {
    if (
      !analysisSessionId ||
      captureInFlight.current ||
      !frameCaptureEnabled.current ||
      !cameraInitializedRef.current ||
      cameraSwitchingRef.current
    ) {
      return;
    }

    captureInFlight.current = true;

    try {
      let photo: Awaited<ReturnType<typeof photoOutput.capturePhotoToFile>>;

      photoCaptureInFlight.current = true;
      try {
        photo = await photoOutput.capturePhotoToFile(
          { flashMode: 'off', enableShutterSound: false },
          {},
        );
      } finally {
        photoCaptureInFlight.current = false;
      }

      if (!frameCaptureEnabled.current || !mountedRef.current) return;

      const result = await visionApi.analyseFrame(
        exerciseCode,
        analysisSessionId,
        photo.filePath,
      );
      if (!frameCaptureEnabled.current || !mountedRef.current) return;

      setLatestFrame(result);
      setError(undefined);

      const calibrated = result.calibrated ?? result.pose_detected;
      if (result.pose_detected && calibrated) {
        lastSpokenGuidance.current = undefined;
      }

      if (initialRepetitions + result.repetitions >= targetRepetitions) {
        if (!autoFinishStarted.current) {
          autoFinishStarted.current = true;
          frameCaptureEnabled.current = false;
          setCameraState('PAUSED');
          finishAndSaveRef.current(result, true).catch(() => undefined);
        }
        return;
      }

      if (!result.pose_detected || !calibrated) {
        if (lastSpokenGuidance.current !== result.feedback) {
          lastSpokenGuidance.current = result.feedback;
          speakCoachCue(result.feedback).catch(() => undefined);
        }
      } else if (!calibrationSpoken.current) {
        calibrationSpoken.current = true;
        lastSpokenGuidance.current = undefined;
        speakCoachCue('Position locked. Begin when you are ready.').catch(
          () => undefined,
        );
      } else if (result.repetitions > lastSpokenRep.current) {
        lastSpokenRep.current = result.repetitions;
        speakCoachCue(String(result.repetitions)).catch(() => undefined);
      } else {
        const newFlag = result.form_flags.find(
          flag => !spokenFlags.current.has(flag),
        );
        if (newFlag) {
          spokenFlags.current.add(newFlag);
          speakCoachCue(result.feedback).catch(() => undefined);
        }
      }
    } catch (caught) {
      if (
        isCameraClosingError(caught) ||
        !mountedRef.current ||
        cameraSwitchingRef.current
      ) {
        return;
      }

      // Do not leave an old skeleton frozen over the preview after a failed
      // frame. The overlay resumes from fresh landmarks when tracking resumes.
      setLatestFrame(undefined);
      setError(visionErrorMessage(caught));
      setCameraState('PAUSED');
    } finally {
      captureInFlight.current = false;
    }
  }, [
    analysisSessionId,
    exerciseCode,
    initialRepetitions,
    photoOutput,
    targetRepetitions,
  ]);

  useEffect(() => {
    if (
      cameraState !== 'RUNNING' ||
      !analysisSessionId ||
      !cameraInitialized ||
      cameraSwitching
    ) {
      return;
    }

    frameCaptureEnabled.current = true;

    analyseNextFrame().catch(() => undefined);
    const interval = setInterval(
      () => analyseNextFrame().catch(() => undefined),
      FRAME_INTERVAL_MS,
    );
    return () => {
      frameCaptureEnabled.current = false;
      clearInterval(interval);
    };
  }, [
    analyseNextFrame,
    analysisSessionId,
    cameraInitialized,
    cameraState,
    cameraSwitching,
  ]);

  const hasUncommittedResult = Boolean(analysisSessionId || pendingSummary);
  usePreventRemove(
    hasUncommittedResult && cameraState !== 'COMPLETE' && !allowCameraExit,
    event => {
      Alert.alert(
        'Leave camera coaching?',
        'This camera set will end. Your earlier workout progress remains saved, but this unfinished set will not count.',
        [
          { text: 'Stay here', style: 'cancel' },
          {
            text: 'End camera set',
            style: 'destructive',
            onPress: async () => {
              frameCaptureEnabled.current = false;
              await waitForPhotoCapture();
              analysisFinishedRef.current = true;
              preferAnimation(workoutSessionId);
              saveCameraProgress(
                resultKey,
                Math.min(
                  targetRepetitions,
                  initialRepetitions + (latestFrame?.repetitions ?? 0),
                ),
              );
              if (analysisSessionId) {
                await visionApi
                  .cancelSession(exerciseCode, analysisSessionId)
                  .catch(() => undefined);
              }
              setAnalysisSessionId(undefined);
              setPendingSummary(undefined);
              setAllowCameraExit(true);
              requestAnimationFrame(() =>
                navigation.dispatch(event.data.action),
              );
            },
          },
        ],
      );
    },
  );

  const startTracking = useCallback(async () => {
    setError(undefined);
    setStartFailed(false);

    try {
      const session = await visionApi.startSession(
        exerciseCode,
        cameraTargetRepetitions,
      );
      analysisFinishedRef.current = false;
      lastSpokenRep.current = 0;
      spokenFlags.current.clear();
      lastSpokenGuidance.current = undefined;
      calibrationSpoken.current = false;
      autoFinishStarted.current = false;
      setAnalysisSessionId(session.session_id);
      setLatestFrame({
        session_id: session.session_id,
        pose_detected: false,
        repetitions: 0,
        target_repetitions: cameraTargetRepetitions,
        phase: session.phase,
        calibrated: session.calibrated ?? false,
        form_flags: [],
        feedback:
          exerciseCode === 'BICEP_CURL'
            ? 'Keep one full arm and the same-side hip visible.'
            : 'Step back until your shoulders, hips, knees and ankles are visible.',
      });
      frameCaptureEnabled.current = true;
      setCameraState('RUNNING');
      speakCoachCue(
        `Camera coaching started. Complete ${cameraTargetRepetitions} controlled ${
          exerciseCode === 'BICEP_CURL' ? 'curls' : 'squats'
        }.`,
      ).catch(() => undefined);
    } catch (caught) {
      setError(visionErrorMessage(caught));
      setStartFailed(true);
    }
  }, [cameraTargetRepetitions, exerciseCode]);

  useEffect(() => {
    if (
      !permission.hasPermission ||
      !device ||
      !cameraInitialized ||
      cameraState !== 'READY' ||
      autoStartAttempted.current
    ) {
      return;
    }

    autoStartAttempted.current = true;
    startTracking().catch(() => undefined);
  }, [
    cameraInitialized,
    cameraState,
    device,
    permission.hasPermission,
    startTracking,
  ]);

  useEffect(() => {
    if (
      !permission.hasPermission ||
      !device ||
      cameraInitialized ||
      cameraState !== 'READY' ||
      startFailed
    ) {
      return;
    }

    const timeout = setTimeout(() => {
      if (!mountedRef.current || cameraInitializedRef.current) return;

      setError(
        'The phone camera did not finish starting. Close any other app using the camera, then try again or continue with the animation.',
      );
      setStartFailed(true);
    }, CAMERA_START_TIMEOUT_MS);

    return () => clearTimeout(timeout);
  }, [
    cameraInitialized,
    cameraState,
    device,
    permission.hasPermission,
    startFailed,
  ]);

  const retryCameraCoach = useCallback(async () => {
    setError(undefined);
    setStartFailed(false);
    autoStartAttempted.current = false;

    if (cameraInitializedRef.current) {
      await startTracking();
      return;
    }

    frameCaptureEnabled.current = false;
    await waitForPhotoCapture();
    setCameraInitialized(false);
    setCameraRestartKey(current => current + 1);
  }, [startTracking, waitForPhotoCapture]);

  async function useAnimationInstead() {
    frameCaptureEnabled.current = false;
    await waitForPhotoCapture();
    stopCoachVoice().catch(() => undefined);
    analysisFinishedRef.current = true;
    preferAnimation(workoutSessionId);
    saveCameraProgress(
      resultKey,
      Math.min(
        targetRepetitions,
        initialRepetitions + (latestFrame?.repetitions ?? 0),
      ),
    );
    const sessionId = analysisSessionRef.current;

    if (sessionId) {
      visionApi.cancelSession(exerciseCode, sessionId).catch(() => undefined);
    }

    setCameraState('PAUSED');
    setAnalysisSessionId(undefined);
    setPendingSummary(undefined);
    setAllowCameraExit(true);
    requestAnimationFrame(() => navigation.goBack());
  }

  async function flipCamera() {
    if (!frontDevice || !backDevice || cameraSwitchingRef.current) return;

    cameraSwitchingRef.current = true;
    setCameraSwitching(true);
    frameCaptureEnabled.current = false;
    await waitForPhotoCapture();
    cameraInitializedRef.current = false;
    setCameraInitialized(false);
    setCameraPosition(current => (current === 'back' ? 'front' : 'back'));
  }

  async function finishAndSave(
    frameResult: VisionFrameResult | undefined = latestFrame,
    automatic = false,
  ) {
    const cameraRepetitions = frameResult?.repetitions ?? 0;
    const repetitions = Math.min(
      targetRepetitions,
      initialRepetitions + cameraRepetitions,
    );
    if (!pendingSummary && repetitions < targetRepetitions) {
      Alert.alert(
        'Set still in progress',
        `Complete ${targetRepetitions - repetitions} more ${
          targetRepetitions - repetitions === 1 ? 'rep' : 'reps'
        } before finishing this set.`,
      );
      frameCaptureEnabled.current = true;
      autoFinishStarted.current = false;
      return;
    }

    frameCaptureEnabled.current = false;
    await waitForPhotoCapture();
    setCameraState('SAVING');
    setError(undefined);

    if (automatic) {
      speakCoachCue('Target reached. Saving your completed set.').catch(
        () => undefined,
      );
    }

    let summary = pendingSummary;
    if (!summary) {
      if (!analysisSessionId) {
        setCameraState('PAUSED');
        setError(
          'The vision session is no longer active. Start the set again.',
        );
        return;
      }

      try {
        summary = await visionApi.finishSession(
          exerciseCode,
          analysisSessionId,
        );
        analysisFinishedRef.current = true;
        setAnalysisSessionId(undefined);
        setPendingSummary(summary);
      } catch (caught) {
        setError(visionErrorMessage(caught));
        setCameraState('PAUSED');
        return;
      }
    }

    if (!summary.completed) {
      setCameraState('PAUSED');
      return;
    }

    try {
      await visionApi.saveWorkoutResult({
        workoutSessionId,
        exerciseId,
        completedSets: setNumber,
        completedRepetitions: Math.min(
          targetRepetitions,
          initialRepetitions + summary.repetitions,
        ),
        averageTempoSeconds: summary.average_tempo_seconds,
        formFlags: summary.form_flags,
        score: summary.score,
      });

      publishResult({
        resultKey,
        repetitions: Math.min(
          targetRepetitions,
          initialRepetitions + summary.repetitions,
        ),
        score: summary.score,
        formFlags: summary.form_flags,
      });
      setSavedSummary(summary);
      setPendingSummary(undefined);
      setCameraState('COMPLETE');
      speakCoachCue(
        `Set complete. ${Math.min(
          targetRepetitions,
          initialRepetitions + summary.repetitions,
        )} repetitions recorded. Your form score is ${Math.round(
          summary.score,
        )} percent. Review your result, then continue when ready.`,
      ).catch(() => undefined);
    } catch (caught) {
      setError(apiErrorMessage(caught, 'The summary could not be saved.'));
      setCameraState('PAUSED');
    }
  }

  finishAndSaveRef.current = finishAndSave;

  function leaveCompletedCamera() {
    if (completionNavigationStarted.current || !mountedRef.current) return;
    completionNavigationStarted.current = true;
    navigation.goBack();
  }

  if (!permission.hasPermission) {
    return (
      <Screen>
        <View style={styles.permissionContent}>
          <View
            style={[
              styles.permissionIcon,
              { backgroundColor: colors.primarySoft },
            ]}
          >
            <AppIcon name="camera" color={colors.primary} size={42} />
          </View>
          <Text style={[styles.permissionTitle, { color: colors.text }]}>
            Camera access
          </Text>
          <Text style={[styles.centerText, { color: colors.muted }]}>
            GymBro needs the camera only while you perform a vision-supported
            set. Frames are analysed and discarded; raw images are not stored.
          </Text>
          <PrimaryButton
            label={
              permission.canRequestPermission ? 'Allow camera' : 'Open settings'
            }
            onPress={() => {
              if (permission.canRequestPermission) {
                permission.requestPermission().catch(() => undefined);
              } else {
                Linking.openSettings().catch(() => undefined);
              }
            }}
          />
          <PrimaryButton
            label="Continue with animation"
            variant="secondary"
            onPress={useAnimationInstead}
          />
        </View>
      </Screen>
    );
  }

  if (!device) {
    return (
      <Screen>
        <View style={styles.permissionContent}>
          <Text style={[styles.permissionTitle, { color: colors.text }]}>
            No camera found
          </Text>
          <Text style={[styles.centerText, { color: colors.muted }]}>
            GymBro cannot access a front or rear camera on this device. You can
            continue the set using the exercise animation.
          </Text>
          <PrimaryButton
            label="Continue with animation"
            onPress={useAnimationInstead}
          />
        </View>
      </Screen>
    );
  }

  const repetitions = Math.min(
    targetRepetitions,
    initialRepetitions +
      (savedSummary?.repetitions ?? latestFrame?.repetitions ?? 0),
  );
  const phase = latestFrame?.phase ?? 'STANDING';
  const calibrated =
    latestFrame?.calibrated ?? latestFrame?.pose_detected ?? false;
  const formFlags = savedSummary?.form_flags ?? latestFrame?.form_flags ?? [];
  const estimatedCaloriesBurned = estimatedCaloriesForRepetitions(
    estimatedCalories,
    plannedSets * targetRepetitions,
    Math.max(0, setNumber - 1) * targetRepetitions + repetitions,
  );

  return (
    <Screen scroll>
      <View style={styles.header}>
        <Pressable
          accessibilityLabel="Back to workout"
          accessibilityRole="button"
          onPress={() => navigation.goBack()}
          style={[styles.roundButton, { backgroundColor: colors.surface }]}
        >
          <AppIcon name="arrowLeft" color={colors.text} size={17} />
        </Pressable>
        <View style={styles.headerCopy}>
          <Text style={[styles.eyebrow, { color: colors.primary }]}>
            VISION COACH
          </Text>
          <Text style={[styles.title, { color: colors.text }]}>
            {exerciseName}
          </Text>
        </View>
        <View
          style={[styles.setBadge, { backgroundColor: colors.primarySoft }]}
        >
          <Text style={[styles.setBadgeText, { color: colors.primary }]}>
            SET {setNumber}
          </Text>
        </View>
      </View>

      <View
        style={[
          styles.elapsedCard,
          {
            backgroundColor: colors.surface,
            borderColor: colors.border,
          },
        ]}
      >
        <View>
          <Text style={[styles.elapsedLabel, { color: colors.muted }]}>
            TOTAL ELAPSED
          </Text>
          <Text style={[styles.elapsedHint, { color: colors.muted }]}>
            Current exercise session
          </Text>
        </View>
        <Text style={[styles.elapsedValue, { color: colors.primary }]}>
          {formatTimer(elapsedSeconds)}
        </Text>
      </View>

      <View style={styles.cameraFrame}>
        {cameraState !== 'COMPLETE' ? (
          <Camera
            key={`${device.id}:${cameraRestartKey}`}
            device={device}
            isActive
            mirrorMode={cameraPosition === 'front' ? 'on' : 'off'}
            onError={cameraError => {
              if (
                cameraSwitchingRef.current ||
                isCameraClosingError(cameraError)
              ) {
                return;
              }

              setError(
                'The phone camera became unavailable. Pause, then try resuming or continue with the animation.',
              );
              setCameraState('PAUSED');
            }}
            onStarted={() => {
              cameraInitializedRef.current = true;
              cameraSwitchingRef.current = false;
              frameCaptureEnabled.current = true;
              setCameraInitialized(true);
              setCameraSwitching(false);
              setStartFailed(false);
              setError(undefined);
            }}
            outputs={[photoOutput]}
            resizeMode="cover"
            style={StyleSheet.absoluteFill}
          />
        ) : (
          <View style={styles.completePanel}>
            <AppIcon name="circleCheck" color={colors.accent} size={72} />
            <Text style={styles.completeTitle}>Set complete</Text>
            <Text style={styles.completeScore}>
              {Math.round(savedSummary?.score ?? 0)}%
            </Text>
            <Text style={styles.completeCaption}>FORM SCORE</Text>
            <Text style={styles.completeMessage}>
              {visionScoreMessage(savedSummary?.score ?? 0)}
            </Text>
            <View style={styles.completeStats}>
              <Text style={styles.completeStat}>
                {repetitions}/{targetRepetitions} reps
              </Text>
              <Text style={styles.completeStat}>
                {savedSummary?.average_tempo_seconds
                  ? `${savedSummary.average_tempo_seconds.toFixed(1)}s tempo`
                  : 'Tempo unavailable'}
              </Text>
              <Text style={styles.completeStat}>
                ~{estimatedCaloriesBurned.toFixed(1)} kcal
              </Text>
            </View>
            <Text style={styles.completeFeedback}>
              {formFlags.length
                ? formFlags.map(formFlagLabel).join(' Â· ')
                : 'No recurring form issues detected.'}
            </Text>
          </View>
        )}

        {cameraState !== 'COMPLETE' ? (
          <>
            {latestFrame?.landmarks?.length ? (
              <PoseSkeletonOverlay landmarks={latestFrame.landmarks} />
            ) : (
              <View
                style={[
                  styles.positionGuide,
                  exerciseCode === 'BICEP_CURL'
                    ? styles.curlPositionGuide
                    : null,
                ]}
              />
            )}
            <View style={styles.liveBadge}>
              <View style={styles.liveDot} />
              <Text style={styles.liveText}>
                {cameraState === 'RUNNING'
                  ? calibrated
                    ? 'LIVE'
                    : 'ALIGN'
                  : 'READY'}
              </Text>
            </View>
            {frontDevice && backDevice ? (
              <Pressable
                accessibilityLabel={`Switch to ${
                  cameraPosition === 'back' ? 'front' : 'rear'
                } camera`}
                accessibilityRole="button"
                disabled={cameraSwitching}
                onPress={() => flipCamera().catch(() => undefined)}
                style={styles.flipButton}
              >
                <AppIcon name="cameraRotate" color="#FFFFFF" size={18} />
                <Text style={styles.flipText}>
                  {cameraPosition === 'back' ? 'FRONT' : 'REAR'}
                </Text>
              </Pressable>
            ) : null}
            <View style={styles.repOverlay}>
              <Text style={styles.repNumber}>{repetitions}</Text>
              <Text style={styles.repTarget}>OF {targetRepetitions} REPS</Text>
            </View>
          </>
        ) : null}
      </View>

      <View style={styles.metricsRow}>
        <View style={[styles.metric, { backgroundColor: colors.surface }]}>
          <Text style={[styles.metricLabel, { color: colors.muted }]}>
            PHASE
          </Text>
          <Text style={[styles.metricValue, { color: colors.text }]}>
            {PHASE_LABELS[phase]}
          </Text>
        </View>
        <View style={[styles.metric, { backgroundColor: colors.surface }]}>
          <Text style={[styles.metricLabel, { color: colors.muted }]}>
            {exerciseCode === 'BICEP_CURL' ? 'ELBOW ANGLE' : 'KNEE ANGLE'}
          </Text>
          <Text style={[styles.metricValue, { color: colors.text }]}>
            {(exerciseCode === 'BICEP_CURL'
              ? latestFrame?.elbow_angle
              : latestFrame?.knee_angle) != null
              ? `${(exerciseCode === 'BICEP_CURL'
                  ? latestFrame?.elbow_angle
                  : latestFrame?.knee_angle
                )?.toFixed(0)}°`
              : exerciseCode === 'BICEP_CURL'
              ? 'Align arm'
              : 'Align body'}
          </Text>
        </View>
        <View style={[styles.metric, { backgroundColor: colors.surface }]}>
          <Text style={[styles.metricLabel, { color: colors.muted }]}>
            TEMPO
          </Text>
          <Text style={[styles.metricValue, { color: colors.text }]}>
            {savedSummary?.average_tempo_seconds
              ? `${savedSummary.average_tempo_seconds.toFixed(1)}s`
              : 'Live'}
          </Text>
        </View>
      </View>

      <View
        style={[styles.liveCalories, { backgroundColor: colors.primarySoft }]}
      >
        <AppIcon name="fire" color={colors.primary} size={15} />
        <Text style={[styles.liveCaloriesText, { color: colors.primary }]}>
          ~{estimatedCaloriesBurned.toFixed(1)} kcal from {repetitions}{' '}
          completed {repetitions === 1 ? 'rep' : 'reps'}
        </Text>
      </View>

      <View style={[styles.feedback, { backgroundColor: colors.primarySoft }]}>
        <AppIcon name="info" color={colors.primary} size={18} />
        <View style={styles.feedbackCopy}>
          <Text style={[styles.feedbackLabel, { color: colors.primary }]}>
            DO THIS NOW
          </Text>
          <Text style={[styles.feedbackText, { color: colors.text }]}>
            {latestFrame?.feedback ??
              (exerciseCode === 'BICEP_CURL'
                ? 'Show one full arm and the same-side hip, then fully straighten that arm to begin.'
                : 'Show your full body, stand upright and hold still briefly to begin.')}
          </Text>
        </View>
      </View>

      {formFlags.length ? (
        <View style={styles.flags}>
          {formFlags.map(flag => (
            <View
              key={flag}
              style={[styles.flag, { borderColor: colors.warning }]}
            >
              <Text style={[styles.flagText, { color: colors.warning }]}>
                {formFlagLabel(flag)}
              </Text>
            </View>
          ))}
        </View>
      ) : null}

      <StatusNotice message={error} tone="error" />

      {cameraState === 'READY' && !startFailed ? (
        <PrimaryButton
          label="Starting camera coach"
          loading
          loadingLabel="Starting camera coach"
          onPress={() => undefined}
        />
      ) : null}
      {cameraState === 'READY' && startFailed ? (
        <View style={styles.controlStack}>
          <PrimaryButton
            label="Try camera again"
            onPress={() => retryCameraCoach().catch(() => undefined)}
          />
          <PrimaryButton
            label="Use animation instead"
            variant="secondary"
            onPress={useAnimationInstead}
          />
        </View>
      ) : null}
      {cameraState === 'RUNNING' || cameraState === 'PAUSED' ? (
        <View style={styles.controlStack}>
          <View style={styles.actions}>
            <PrimaryButton
              label={cameraState === 'PAUSED' ? 'Resume' : 'Pause'}
              variant="secondary"
              onPress={() => {
                if (cameraState === 'PAUSED') {
                  frameCaptureEnabled.current = true;
                  setCameraState('RUNNING');
                } else {
                  frameCaptureEnabled.current = false;
                  setCameraState('PAUSED');
                }
              }}
            />
            <PrimaryButton
              label="Finish set"
              onPress={() => finishAndSave().catch(() => undefined)}
            />
          </View>
          <PrimaryButton
            label="Stop camera and use animation"
            variant="secondary"
            onPress={useAnimationInstead}
          />
        </View>
      ) : null}
      {cameraState === 'SAVING' ? (
        <PrimaryButton
          label="Saving result"
          loading
          onPress={() => undefined}
        />
      ) : null}
      {cameraState === 'COMPLETE' ? (
        <PrimaryButton
          label="Continue workout"
          onPress={leaveCompletedCamera}
        />
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: { alignItems: 'center', flexDirection: 'row', gap: 12 },
  headerCopy: { flex: 1 },
  roundButton: {
    alignItems: 'center',
    borderRadius: 22,
    height: 44,
    justifyContent: 'center',
    width: 44,
  },
  eyebrow: {
    fontFamily: fonts.body,
    fontSize: 10,
    fontWeight: '900',
    letterSpacing: 1.3,
  },
  title: { fontFamily: fonts.displaySemibold, fontSize: 24 },
  setBadge: { borderRadius: 18, paddingHorizontal: 12, paddingVertical: 8 },
  setBadgeText: { fontFamily: fonts.body, fontSize: 11, fontWeight: '900' },
  elapsedCard: {
    alignItems: 'center',
    borderRadius: 16,
    borderWidth: 1,
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: 15,
    paddingVertical: 10,
  },
  elapsedLabel: {
    fontFamily: fonts.body,
    fontSize: 9,
    fontWeight: '900',
    letterSpacing: 1,
  },
  elapsedHint: {
    fontFamily: fonts.body,
    fontSize: 11,
    marginTop: 2,
  },
  elapsedValue: {
    fontFamily: fonts.display,
    fontSize: 26,
  },
  cameraFrame: {
    alignSelf: 'center',
    aspectRatio: 3 / 4,
    backgroundColor: '#050706',
    borderRadius: 24,
    overflow: 'hidden',
    width: '100%',
  },
  positionGuide: {
    borderColor: 'rgba(255,255,255,0.65)',
    borderRadius: 90,
    borderStyle: 'dashed',
    borderWidth: 1.5,
    bottom: 28,
    left: '25%',
    position: 'absolute',
    right: '25%',
    top: 38,
  },
  curlPositionGuide: {
    borderRadius: 70,
    bottom: 70,
    left: '17%',
    right: '17%',
    top: 70,
  },
  liveBadge: {
    alignItems: 'center',
    backgroundColor: 'rgba(7,12,9,0.72)',
    borderRadius: 14,
    flexDirection: 'row',
    gap: 7,
    left: 14,
    paddingHorizontal: 10,
    paddingVertical: 7,
    position: 'absolute',
    top: 14,
  },
  liveDot: { backgroundColor: '#62C78C', borderRadius: 5, height: 9, width: 9 },
  liveText: {
    color: '#FFFFFF',
    fontFamily: fonts.body,
    fontSize: 10,
    fontWeight: '900',
    letterSpacing: 1,
  },
  flipButton: {
    alignItems: 'center',
    backgroundColor: 'rgba(7,12,9,0.76)',
    borderRadius: 17,
    bottom: 16,
    flexDirection: 'row',
    gap: 7,
    left: 16,
    paddingHorizontal: 12,
    paddingVertical: 9,
    position: 'absolute',
  },
  flipText: {
    color: '#FFFFFF',
    fontFamily: fonts.body,
    fontSize: 9,
    fontWeight: '900',
    letterSpacing: 0.8,
  },
  repOverlay: {
    alignItems: 'flex-end',
    backgroundColor: 'rgba(7,12,9,0.72)',
    borderRadius: 16,
    paddingHorizontal: 13,
    paddingVertical: 8,
    position: 'absolute',
    right: 14,
    top: 14,
  },
  repNumber: {
    color: '#FFFFFF',
    fontFamily: fonts.display,
    fontSize: 38,
    lineHeight: 39,
  },
  repTarget: {
    color: '#D7E6DC',
    fontFamily: fonts.body,
    fontSize: 9,
    fontWeight: '900',
  },
  metricsRow: { flexDirection: 'row', gap: 8 },
  liveCalories: {
    alignItems: 'center',
    borderRadius: 14,
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: 13,
    paddingVertical: 11,
  },
  liveCaloriesText: {
    fontFamily: fonts.body,
    fontSize: 12,
    fontWeight: '900',
  },
  metric: {
    borderRadius: 14,
    flex: 1,
    paddingHorizontal: 10,
    paddingVertical: 10,
  },
  metricLabel: {
    fontFamily: fonts.body,
    fontSize: 8,
    fontWeight: '900',
    letterSpacing: 0.8,
  },
  metricValue: {
    fontFamily: fonts.displaySemibold,
    fontSize: 15,
    marginTop: 3,
  },
  feedback: {
    alignItems: 'flex-start',
    borderRadius: 15,
    flexDirection: 'row',
    gap: 10,
    padding: 13,
  },
  feedbackCopy: { flex: 1, gap: 3 },
  feedbackLabel: {
    fontFamily: fonts.body,
    fontSize: 9,
    fontWeight: '900',
    letterSpacing: 1,
  },
  feedbackText: {
    fontFamily: fonts.body,
    fontSize: 13,
    fontWeight: '700',
    lineHeight: 18,
  },
  flags: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  flag: {
    borderRadius: 15,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  flagText: { fontFamily: fonts.body, fontSize: 11, fontWeight: '800' },
  actions: { flexDirection: 'row', gap: 10 },
  controlStack: { gap: 10 },
  permissionContent: { flex: 1, gap: 18, justifyContent: 'center' },
  permissionIcon: {
    alignItems: 'center',
    alignSelf: 'center',
    borderRadius: 42,
    height: 84,
    justifyContent: 'center',
    width: 84,
  },
  permissionTitle: {
    fontFamily: fonts.displaySemibold,
    fontSize: 30,
    textAlign: 'center',
  },
  centerText: {
    fontFamily: fonts.body,
    fontSize: 15,
    lineHeight: 23,
    textAlign: 'center',
  },
  completePanel: {
    alignItems: 'center',
    flex: 1,
    justifyContent: 'center',
    padding: 20,
  },
  completeTitle: {
    color: '#FFFFFF',
    fontFamily: fonts.displaySemibold,
    fontSize: 27,
    marginTop: 14,
  },
  completeScore: {
    color: '#C9F26B',
    fontFamily: fonts.display,
    fontSize: 50,
    marginTop: 8,
  },
  completeCaption: {
    color: '#CBD6CE',
    fontFamily: fonts.body,
    fontSize: 10,
    fontWeight: '900',
    letterSpacing: 1.2,
  },
  completeMessage: {
    color: '#FFFFFF',
    fontFamily: fonts.body,
    fontSize: 13,
    lineHeight: 18,
    marginTop: 9,
    textAlign: 'center',
  },
  completeStats: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 7,
    justifyContent: 'center',
    marginTop: 13,
  },
  completeStat: {
    backgroundColor: 'rgba(255,255,255,0.1)',
    borderRadius: 99,
    color: '#E8EFEA',
    fontFamily: fonts.body,
    fontSize: 10,
    fontWeight: '800',
    paddingHorizontal: 9,
    paddingVertical: 6,
  },
  completeFeedback: {
    color: '#CBD6CE',
    fontFamily: fonts.body,
    fontSize: 11,
    lineHeight: 16,
    marginTop: 12,
    textAlign: 'center',
  },
});
