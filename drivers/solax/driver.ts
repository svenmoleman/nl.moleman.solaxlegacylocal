import Homey from 'homey';
// Node ESM uses .js specifiers for the compiled TypeScript modules.
// eslint-disable-next-line import/no-unresolved, import/extensions, node/no-missing-import
import { createPairingDevice, PairingError, type PairedDevice } from './pairing.js';
// eslint-disable-next-line import/no-unresolved, import/extensions, node/no-missing-import
import { solaxClient } from './solax-client.js';

export default class SolaXLegacyLocal extends Homey.Driver {

  /**
   * onInit is called when the driver is initialized.
   */
  public override async onInit() {
    this.log('SolaXLegacyLocal has been initialized');
  }

  public override async onPair(session: Homey.Driver.PairSession) {
    let pairedDevice: PairedDevice | undefined;

    session.setHandler('connect', async (host: unknown) => {
      pairedDevice = undefined;
      try {
        pairedDevice = await createPairingDevice(
          host,
          solaxClient,
          this.homey.__('pair.device_name'),
        );
        return { success: true };
      } catch (error) {
        const errorKey = error instanceof PairingError ? error.code : 'connection_failed';
        return {
          success: false,
          message: this.homey.__(`pair.errors.${errorKey}`),
        };
      }
    });

    session.setHandler('list_devices', async () => {
      if (!pairedDevice) {
        throw new Error(this.homey.__('pair.errors.connect_first'));
      }
      return [pairedDevice];
    });
  }

}
