export interface CapabilityMigrationDevice {
  hasCapability: (capabilityId: string) => boolean;
  removeCapability: (capabilityId: string) => Promise<void>;
}

export async function removeLegacyDailyEnergyCapability(device: CapabilityMigrationDevice): Promise<void> {
  if (device.hasCapability('measure_energy_today')) {
    await device.removeCapability('measure_energy_today');
  }
}
