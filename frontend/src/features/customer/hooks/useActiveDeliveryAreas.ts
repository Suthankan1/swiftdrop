import { useQuery } from '@tanstack/react-query'
import { createPricingApi } from '../api/pricing'

/** Public catalogue used for area suggestions. Manual filters also accept historical area codes. */
export function useActiveDeliveryAreas(enabled: boolean) {
  return useQuery({
    queryKey: ['public', 'pricing-zones'],
    queryFn: async ({ signal }) => (await createPricingApi().listZones(signal)).zones,
    enabled,
    staleTime: 60_000,
    retry: false,
  })
}
