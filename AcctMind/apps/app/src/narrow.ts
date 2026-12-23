import { useWindowDimensions } from 'react-native';
import { usePhoneText } from './Typography';

/** A phone held upright: at phone text sizes a ledger row and an account head no longer fit on one line. */
export function useNarrowPhone(): boolean {
  const phone = usePhoneText();
  return useWindowDimensions().width < 600 && phone;
}
