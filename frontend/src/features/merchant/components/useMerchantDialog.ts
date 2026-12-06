import { useModalFocus } from '../../../components/ui/useModalFocus'

export function useMerchantDialog(open: boolean, onClose: () => void, busy = false) {
  return useModalFocus(open, onClose, { busy })
}
