import type { API, MatterAccessory } from 'homebridge';
import type { NarwalDevice, VacuumState } from './models';
import type { NarwalTransport } from './protocol/transport';

export function createMatterVacuum(api: API, device: NarwalDevice, transport: NarwalTransport): MatterAccessory {
  if (!api.matter) throw new Error('Homebridge Matter API is unavailable.');
  const uuid = api.matter.uuid.generate(device.id);
  const modes = [{ label: 'Idle', mode: 0, modeTags: [{ value: 16384 }] }, { label: 'Cleaning', mode: 1, modeTags: [{ value: 16385 }] }];
  const updateOperational = (attrs: Record<string, unknown>) => api.matter!.updateAccessoryState(uuid, 'rvcOperationalState', attrs);
  const updateRunMode = (currentMode: number) => api.matter!.updateAccessoryState(uuid, 'rvcRunMode', { currentMode });

  const accessory = {
    UUID: uuid,
    displayName: device.name,
    deviceType: api.matter.deviceTypes.RoboticVacuumCleaner,
    serialNumber: 'Not exposed',
    manufacturer: 'Narwal',
    model: device.model ?? device.productId,
    firmwareRevision: device.firmwareVersion ?? 'Unknown',
    hardwareRevision: 'Unknown',
    context: { narwalDeviceId: device.id, productId: device.productId },
    clusters: {
      powerSource: { status: 1, order: 0, description: 'Battery', batPercentRemaining: 200, batChargeLevel: 0, batReplaceability: 1 },
      rvcRunMode: { supportedModes: modes, currentMode: 0 },
      rvcOperationalState: {
        operationalStateList: [
          { operationalStateId: 0 }, { operationalStateId: 1 }, { operationalStateId: 2 },
          { operationalStateId: 3 }, { operationalStateId: 64 }, { operationalStateId: 65 }, { operationalStateId: 66 }
        ],
        operationalState: 66
      }
    },
    handlers: {
      rvcRunMode: {
        changeToMode: async (request: { newMode: number }) => {
          if (request.newMode === 1) {
            await transport.start(device);
            await Promise.all([updateRunMode(1), updateOperational({ operationalState: 1 })]);
          } else if (request.newMode === 0) {
            await transport.pause(device);
            await Promise.all([updateRunMode(0), updateOperational({ operationalState: 0 })]);
          } else {
            throw new Error('Unsupported run mode for this device.');
          }
        }
      },
      rvcOperationalState: {
        pause: async () => { await transport.pause(device); await updateOperational({ operationalState: 2 }); },
        resume: async () => { await transport.resume(device); await Promise.all([updateRunMode(1), updateOperational({ operationalState: 1 })]); },
        goHome: async () => { await transport.returnToDock(device); await Promise.all([updateRunMode(0), updateOperational({ operationalState: 64 })]); }
      }
    }
  };
  return accessory as unknown as MatterAccessory;
}

export async function syncMatterVacuumState(api: API, device: NarwalDevice, transport: NarwalTransport): Promise<void> {
  if (!api.matter) return;
  const uuid = api.matter.uuid.generate(device.id);
  const current: VacuumState = await transport.getState(device);
  const operationalState = current.activity === 'cleaning' ? 1
    : current.activity === 'paused' ? 2
    : current.activity === 'returning' ? 64
    : current.activity === 'docked' ? 66
    : current.activity === 'error' ? 3 : 0;
  const updates: Promise<void>[] = [
    api.matter.updateAccessoryState(uuid, 'rvcOperationalState', { operationalState }),
  ];
  if (typeof current.batteryLevel === 'number') {
    updates.push(api.matter.updateAccessoryState(uuid, 'powerSource', {
      batPercentRemaining: Math.max(0, Math.min(200, Math.round(current.batteryLevel * 2))),
      batChargeLevel: current.batteryLevel <= 10 ? 2 : current.batteryLevel <= 20 ? 1 : 0
    }));
  }
  await Promise.all(updates);
}
