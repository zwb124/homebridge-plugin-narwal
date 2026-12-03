import type { API, MatterAccessory } from 'homebridge';
import type { NarwalDevice, VacuumState } from './models';
import type { NarwalTransport } from './protocol/transport';

const RUN_MODE_IDLE = 0;
const RUN_MODE_CLEANING = 1;

const OPERATIONAL_STATES = [
  { operationalStateId: 0, operationalStateLabel: 'Stopped' },
  { operationalStateId: 1, operationalStateLabel: 'Running' },
  { operationalStateId: 2, operationalStateLabel: 'Paused' },
  { operationalStateId: 3, operationalStateLabel: 'Error' },
  { operationalStateId: 64, operationalStateLabel: 'Seeking charger' },
  { operationalStateId: 65, operationalStateLabel: 'Charging' },
  { operationalStateId: 66, operationalStateLabel: 'Docked' },
];

function getRunMode(activity: VacuumState['activity']): number {
  return activity === 'cleaning' ? RUN_MODE_CLEANING : RUN_MODE_IDLE;
}

function getOperationalState(state: VacuumState): number {
  if (state.activity === 'cleaning') return 1;
  if (state.activity === 'paused') return 2;
  if (state.activity === 'returning') return 64;
  if (state.activity === 'error') return 3;
  if (state.activity === 'docked') return state.charging ? 65 : 66;
  return 0;
}

export function createMatterVacuum(api: API, device: NarwalDevice, transport: NarwalTransport): MatterAccessory {
  const matter = api.matter;
  if (!matter) throw new Error('Homebridge Matter API is unavailable.');

  const uuid = matter.uuid.generate(device.id);
  const modes = [
    { label: 'Idle', mode: RUN_MODE_IDLE, modeTags: [{ value: 16384 }] },
    { label: 'Cleaning', mode: RUN_MODE_CLEANING, modeTags: [{ value: 16385 }] },
  ];

  const updateOperational = (operationalState: number) =>
    matter.updateAccessoryState(uuid, matter.clusterNames.RvcOperationalState, { operationalState });

  const updateRunMode = (currentMode: number) =>
    matter.updateAccessoryState(uuid, matter.clusterNames.RvcRunMode, { currentMode });

  const accessory: MatterAccessory = {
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
          if (newMode === RUN_MODE_CLEANING) {
            await transport.start(device);
            await updateRunMode(RUN_MODE_CLEANING);
            await updateOperational(1);
            return;
          }

          if (newMode === RUN_MODE_IDLE) {
            // Idle/Stop ends the current task in place; it does not recall to dock.
            await transport.stop(device);
            await updateRunMode(RUN_MODE_IDLE);
            await updateOperational(0);
            return;
          }

          throw new Error('Unsupported run mode for this device.');
        },
      },
      rvcOperationalState: {
        pause: async () => {
          await transport.pause(device);
          await updateOperational(2);
        },
        resume: async () => {
          await transport.resume(device);
          await updateRunMode(RUN_MODE_CLEANING);
          await updateOperational(1);
        },
        goHome: async () => {
          await transport.returnToDock(device);
          await updateRunMode(RUN_MODE_IDLE);
          await updateOperational(64);
        },
      },
    },
  };

  return accessory;
}

export async function syncMatterVacuumState(api: API, device: NarwalDevice, transport: NarwalTransport): Promise<void> {
  const matter = api.matter;
  if (!matter) return;

  const uuid = matter.uuid.generate(device.id);
  const current = await transport.getState(device);

  await Promise.all([
    matter.updateAccessoryState(uuid, matter.clusterNames.RvcOperationalState, {
      operationalState: getOperationalState(current),
    }),
    matter.updateAccessoryState(uuid, matter.clusterNames.RvcRunMode, {
      currentMode: getRunMode(current.activity),
    }),
    ...(typeof current.batteryLevel === 'number'
      ? [matter.updateAccessoryState(uuid, matter.clusterNames.PowerSource, {
        batPercentRemaining: Math.max(0, Math.min(200, Math.round(current.batteryLevel * 2))),
        batChargeLevel: current.batteryLevel <= 10 ? 2 : current.batteryLevel <= 20 ? 1 : 0,
      })]
      : []),
  ]);
}
