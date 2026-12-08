import { createEVMClient } from '@metamask/connect-evm';
import { EthereumProvider } from '@walletconnect/ethereum-provider';
import QRCode from 'qrcode';

window.RobinhoodMetaMaskConnect = { createEVMClient };
window.RobinhoodWalletConnect = { createProvider: (options) => EthereumProvider.init(options), toDataURL: (value) => QRCode.toDataURL(value, { errorCorrectionLevel: 'M', margin: 2, width: 520 }) };
