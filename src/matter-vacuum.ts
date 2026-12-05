import type { API, Logging, MatterAccessory } from 'homebridge';
import type { NarwalDevice, VacuumState } from './models';
import type { NarwalTransport } from './protocol/transport';

const RUN_MODE_IDLE = 0;
const RUN_MODE_CLEANING = 1;

// A successful goHome command is authoritative intent while the robot's
// cloud status catches up. Clear it when the robot reports docked/idle.
const RETURNING_INTENT_TIMEOUT_MS = 10 * 60 * 1000;
const returningSince = new Map<string, number>();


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

export function createMatterVacuum(api: API, device: NarwalDevice, transport: NarwalTransport, log: Logging): MatterAccessory {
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
      rvcOperationalState: {
        operationalStateList: OPERATIONAL_STATES,
        operationalState: 66,
      },
    },
    handlers: {
      rvcRunMode: {
        changeToMode: async ({ newMode }) => {
          log.info(`Matter changeToMode requested for ${device.name}: newMode=${newMode}.`);
          try {
            if (newMode === RUN_MODE_CLEANING) {
              log.info(`Matter changeToMode dispatching START for ${device.name}.`);
              await transport.start(device);
              log.info(`Matter START command completed for ${device.name}.`);
              return;
            }
            if (newMode === RUN_MODE_IDLE) {
              // Stop ends the current task in place; it does not recall to dock.
              log.info(`Matter changeToMode dispatching STOP (force_end) for ${device.name}.`);
              await transport.stop(device);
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
      rvcOperationalState: {
        pause: async () => {
          log.info(`Matter pause requested for ${device.name}.`);
          try {
            await transport.pause(device);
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
  const current = await transport.getState(device);
  const requestedReturnAt = returningSince.get(device.id);
  const returnIntentActive = requestedReturnAt !== undefined
    && Date.now() - requestedReturnAt < RETURNING_INTENT_TIMEOUT_MS;
  if (current.activity === 'docked' || current.activity === 'idle'
    || (requestedReturnAt !== undefined && !returnIntentActive)) {
    returningSince.delete(device.id);
  }
  const displayedActivity = returnIntentActive && current.activity !== 'docked' && current.activity !== 'idle'
    ? 'returning'
    : current.activity;
  const displayedState: VacuumState = { ...current, activity: displayedActivity };

  await Promise.all([
    matter.updateAccessoryState(uuid, matter.clusterNames.RvcOperationalState, {
      operationalState: getOperationalState(displayedState),
    }),
    matter.updateAccessoryState(uuid, matter.clusterNames.RvcRunMode, {
      currentMode: getRunMode(displayedState.activity),
    }),
    ...(typeof current.batteryLevel === 'number'
      ? [matter.updateAccessoryState(uuid, matter.clusterNames.PowerSource, {
        batPercentRemaining: Math.max(0, Math.min(200, Math.round(current.batteryLevel * 2))),
        batChargeLevel: current.batteryLevel <= 10 ? 2 : current.batteryLevel <= 20 ? 1 : 0,
      })]
      : []),
  ]);
}
