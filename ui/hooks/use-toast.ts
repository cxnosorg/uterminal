import { useCallback, useEffect, useState } from 'react';
import { errorMessage } from '../lib/errors';

export function useToast() {
  const [toast, setToast] = useState<{ message: string } | null>(null);
  const report = useCallback((error: unknown) => setToast({ message: errorMessage(error) }), []);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 5000);
    return () => clearTimeout(timer);
  }, [toast]);
  return { toast, report };
}
