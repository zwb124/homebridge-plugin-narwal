import type { API, Logging, MatterAccessory } from 'homebridge';
import type { NarwalCleanMode, NarwalDevice, NarwalMapInfo, VacuumState } from './models';
import type { NarwalTransport } from './protocol/transport';

const RUN_MODE_IDLE = 0;
const RUN_MODE_CLEANING = 1;

const CLEAN_MODE_VACUUM = 0;
const CLEAN_MODE_MOP = 1;
const CLEAN_MODE_VACUUM_AND_MOP = 2;
const CLEAN_MODE_VACUUM_THEN_MOP = 3;
const DEFAULT_CLEAN_MODE = CLEAN_MODE_VACUUM_THEN_MOP;
const selectedCleanModes = new Map<string, number>();

const CLEAN_MODES = [
  { label: 'Vacuum', mode: CLEAN_MODE_VACUUM, modeTags: [{ value: 16385 }] },
  { label: 'Mop', mode: CLEAN_MODE_MOP, modeTags: [{ value: 16386 }] },
  { label: 'Vacuum & Mop', mode: CLEAN_MODE_VACUUM_AND_MOP, modeTags: [{ value: 16385 }, { value: 16386 }] },
  { label: 'Deep Clean', mode: CLEAN_MODE_VACUUM_THEN_MOP, modeTags: [{ value: 16384 }, { value: 16385 }, { value: 16386 }] },
];

function getNarwalCleanMode(mode: number): NarwalCleanMode {
  switch (mode) {
    case CLEAN_MODE_VACUUM: return 'vacuum';
    case CLEAN_MODE_MOP: return 'mop';
    case CLEAN_MODE_VACUUM_AND_MOP: return 'vacuumAndMop';
    case CLEAN_MODE_VACUUM_THEN_MOP: return 'vacuumThenMop';
    default: throw new Error(`Unsupported clean mode: ${mode}.`);
  }
}

// A successful goHome command is authoritative intent while the robot's
// cloud status catches up. Clear it when the robot reports docked/idle.
const RETURNING_INTENT_TIMEOUT_MS = 10 * 60 * 1000;
const returningSince = new Map<string, number>();

// The cloud may continue reporting Docked briefly after accepting a clean
// task. Keep Matter in Running during that startup window so Pause is valid.
const STARTING_INTENT_TIMEOUT_MS = 45 * 1000;
const startingSince = new Map<string, number>();


// Matter only permits operationalStateLabel for manufacturer-specific
// OperationalStateIDs (128-191). Standard states must omit the label.
const OPERATIONAL_STATES = [
  { operationalStateId: 0 },
  { operationalStateId: 1 },
  { operationalStateId: 2 },
  { operationalStateId: 3 },
  { operationalStateId: 64 },
  { operationalStateId: 65 },
  { operationalStateId: 66 },
];

function getRunMode(activity: VacuumState['activity']): number {
  return activity === 'cleaning' || activity === 'paused' ? RUN_MODE_CLEANING : RUN_MODE_IDLE;
}

function getOperationalState(state: VacuumState): number {
  if (state.activity === 'cleaning') return 1;
  if (state.activity === 'paused') return 2;
  if (state.activity === 'returning') return 64;
  if (state.activity === 'error') return 3;
  if (state.activity === 'docked') return state.charging ? 65 : 66;
  return 0;
}

export function createMatterVacuum(api: API, device: NarwalDevice, transport: NarwalTransport, log: Logging, mapInfo?: NarwalMapInfo): MatterAccessory {
  const matter = api.matter;
  if (!matter) throw new Error('Homebridge Matter API is unavailable.');

  const uuid = matter.uuid.generate(device.id);
  const modes = [
    { label: 'Idle', mode: RUN_MODE_IDLE, modeTags: [{ value: 16384 }] },
    { label: 'Cleaning', mode: RUN_MODE_CLEANING, modeTags: [{ value: 16385 }] },
  ];

  return {
    UUID: uuid,
    displayName: device.name,
    deviceType: matter.deviceTypes.RoboticVacuumCleaner,
    serialNumber: 'Not exposed',
    manufacturer: 'Narwal',
    model: device.model ?? device.productId,
    firmwareRevision: device.firmwareVersion ?? 'Unknown',
    context: { narwalDeviceId: device.id, productId: device.productId },
    clusters: {
      powerSource: {
        status: 0,
        order: 0,
        description: 'Battery',
        batPercentRemaining: 200,
        batChargeLevel: 0,
        batReplaceability: 1,
      },
      rvcRunMode: { supportedModes: modes, currentMode: RUN_MODE_IDLE },
      rvcCleanMode: { supportedModes: CLEAN_MODES, currentMode: DEFAULT_CLEAN_MODE },
      rvcOperationalState: {
        operationalStateList: OPERATIONAL_STATES,
        operationalState: 66,
      },
      ...(mapInfo && mapInfo.mapId && mapInfo.rooms.length > 0 ? {
        serviceArea: {
          supportedMaps: [{ mapId: mapInfo.mapId, name: mapInfo.mapName || 'Main map' }],
          supportedAreas: mapInfo.rooms
            .filter((room) => !mapInfo.noGoRoomIds.includes(room.id))
            .map((room) => ({
              areaId: room.id,
              mapId: mapInfo.mapId!,
              areaInfo: {
                locationInfo: { locationName: room.name, floorNumber: null, areaType: null },
                landmarkInfo: null,
              },
            })),
          selectedAreas: [],
        },
      } : {}),
    },
    handlers: {
      identify: {
        identify: async () => {
          log.info(`Matter identify requested for ${device.name}; triggering Narwal locate sound.`);
          try {
            await transport.locate(device);
            log.info(`Narwal locate sound command completed for ${device.name}.`);
          } catch (error) {
            const detail = error instanceof Error ? error.stack ?? error.message : String(error);
            log.error(`Narwal locate sound command failed for ${device.name}: ${detail}`);
            throw error;
          }
        },
      },
      rvcRunMode: {
        changeToMode: async ({ newMode }) => {
          log.info(`Matter changeToMode requested for ${device.name}: newMode=${newMode}.`);
          try {
            if (newMode === RUN_MODE_CLEANING) {
              const cleanMode = selectedCleanModes.get(device.id) ?? DEFAULT_CLEAN_MODE;
              log.info(`Matter changeToMode dispatching START for ${device.name} with cleanMode=${cleanMode}.`);
              await transport.start(device, getNarwalCleanMode(cleanMode));
              startingSince.set(device.id, Date.now());
              await Promise.all([
                matter.updateAccessoryState(uuid, matter.clusterNames.RvcOperationalState, { operationalState: 1 }),
                matter.updateAccessoryState(uuid, matter.clusterNames.RvcRunMode, { currentMode: RUN_MODE_CLEANING }),
              ]);
              log.info(`Matter START command completed for ${device.name}; showing Running while the robot leaves its dock.`);
              return;
            }
            if (newMode === RUN_MODE_IDLE) {
              startingSince.delete(device.id);
              returningSince.delete(device.id);
              // Stop ends the current task in place; it does not recall to dock.
              log.info(`Matter changeToMode dispatching STOP (force_end) for ${device.name}.`);
              await transport.stop(device);
              await Promise.all([
                matter.updateAccessoryState(uuid, matter.clusterNames.RvcOperationalState, { operationalState: 0 }),
                matter.updateAccessoryState(uuid, matter.clusterNames.RvcRunMode, { currentMode: RUN_MODE_IDLE }),
              ]);
              log.info(`Matter STOP command completed for ${device.name}.`);
              return;
            }
            throw new Error(`Unsupported run mode for this device: ${newMode}.`);
          } catch (error) {
            const detail = error instanceof Error ? error.stack ?? error.message : String(error);
            log.error(`Matter changeToMode failed for ${device.name} (newMode=${newMode}): ${detail}`);
            throw error;
          }
        },
      },
      rvcCleanMode: {
        changeToMode: async ({ newMode }) => {
          log.info(`Matter clean mode requested for ${device.name}: newMode=${newMode}.`);
          if (!CLEAN_MODES.some((mode) => mode.mode === newMode)) {
            throw new Error(`Unsupported clean mode for this device: ${newMode}.`);
          }
          selectedCleanModes.set(device.id, newMode);
          await matter.updateAccessoryState(uuid, matter.clusterNames.RvcCleanMode, { currentMode: newMode });
          log.info(`Matter clean mode set for ${device.name}: newMode=${newMode}; it will be used on the next clean start.`);
        },
      },
      ...(mapInfo && mapInfo.mapId && mapInfo.rooms.length > 0 ? {
        serviceArea: {
          selectAreas: async ({ newAreas }) => {
            transport.setSelectedAreas(device, newAreas);
            log.info(newAreas.length > 0
              ? `Matter room selection updated for ${device.name}: ${newAreas.join(', ')}.`
              : `Matter room selection cleared for ${device.name}; the next clean will cover all available rooms.`);
          },
        },
      } : {}),
      rvcOperationalState: {
        pause: async () => {
          log.info(`Matter pause requested for ${device.name}.`);
          try {
            await transport.pause(device);
            await Promise.all([
              matter.updateAccessoryState(uuid, matter.clusterNames.RvcOperationalState, { operationalState: 2 }),
              matter.updateAccessoryState(uuid, matter.clusterNames.RvcRunMode, { currentMode: RUN_MODE_CLEANING }),
            ]);
            log.info(`Matter pause command completed for ${device.name}.`);
          } catch (error) {
            const detail = error instanceof Error ? error.stack ?? error.message : String(error);
            log.error(`Matter pause command failed for ${device.name}: ${detail}`);
            throw error;
          }
        },
        resume: async () => {
          log.info(`Matter resume requested for ${device.name}.`);
          try {
            await transport.resume(device);
            await matter.updateAccessoryState(uuid, matter.clusterNames.RvcOperationalState, { operationalState: 1 });
            log.info(`Matter resume command completed for ${device.name}.`);
          } catch (error) {
            const detail = error instanceof Error ? error.stack ?? error.message : String(error);
            log.error(`Matter resume command failed for ${device.name}: ${detail}`);
            throw error;
          }
        },
        goHome: async () => {
          log.info(`Matter goHome requested for ${device.name}.`);
          try {
            await transport.returnToDock(device);
            startingSince.delete(device.id);
            returningSince.set(device.id, Date.now());
            log.info(`Matter goHome command completed for ${device.name}; showing Returning until dock status is reported.`);
            await syncMatterVacuumState(api, device, transport);
          } catch (error) {
            const detail = error instanceof Error ? error.stack ?? error.message : String(error);
            log.error(`Matter goHome command failed for ${device.name}: ${detail}`);
            throw error;
          }
        },
      },
    },
  };
}

export async function syncMatterVacuumState(api: API, device: NarwalDevice, transport: NarwalTransport): Promise<void> {
  const matter = api.matter;
  if (!matter) return;

  const uuid = matter.uuid.generate(device.id);
  const serviceAreaState = await matter.getAccessoryState(uuid, matter.clusterNames.ServiceArea);
  if (Array.isArray(serviceAreaState?.selectedAreas)) {
    transport.setSelectedAreas(device, serviceAreaState.selectedAreas);
  }
  const current = await transport.getState(device);
  const now = Date.now();
  const requestedStartAt = startingSince.get(device.id);
  const startIntentActive = requestedStartAt !== undefined
    && now - requestedStartAt < STARTING_INTENT_TIMEOUT_MS;
  if (current.activity === 'cleaning' || current.activity === 'paused' || current.activity === 'returning'
    || (requestedStartAt !== undefined && !startIntentActive)) {
    startingSince.delete(device.id);
  }

  const requestedReturnAt = returningSince.get(device.id);
  const returnIntentActive = requestedReturnAt !== undefined
    && now - requestedReturnAt < RETURNING_INTENT_TIMEOUT_MS;
  if (current.activity === 'docked' || current.activity === 'idle'
    || (requestedReturnAt !== undefined && !returnIntentActive)) {
    returningSince.delete(device.id);
  }

  // Matter rejects Pause while the reported state is Docked/Charging. A
  // successful start command is treated as Running until cloud state catches up.
  let displayedActivity = startIntentActive
    && current.activity !== 'cleaning' && current.activity !== 'paused' && current.activity !== 'returning'
    ? 'cleaning'
    : current.activity;
  if (returnIntentActive && current.activity !== 'docked' && current.activity !== 'idle') {
    displayedActivity = 'returning';
  }
  const displayedState: VacuumState = { ...current, activity: displayedActivity };

  await Promise.all([
    matter.updateAccessoryState(uuid, matter.clusterNames.RvcOperationalState, {
      operationalState: getOperationalState(displayedState),
    }),
    matter.updateAccessoryState(uuid, matter.clusterNames.RvcRunMode, {
      currentMode: getRunMode(displayedState.activity),
    }),
    matter.updateAccessoryState(uuid, matter.clusterNames.RvcCleanMode, {
      currentMode: selectedCleanModes.get(device.id) ?? DEFAULT_CLEAN_MODE,
    }),
    ...(typeof current.batteryLevel === 'number'
      ? [matter.updateAccessoryState(uuid, matter.clusterNames.PowerSource, {
        batPercentRemaining: Math.max(0, Math.min(200, Math.round(current.batteryLevel * 2))),
        batChargeLevel: current.batteryLevel <= 10 ? 2 : current.batteryLevel <= 20 ? 1 : 0,
      })]
      : []),
  ]);
}
