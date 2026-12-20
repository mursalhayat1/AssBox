import { VenetianMask } from 'lucide-react';
import { toast } from 'sonner';
import { GlassIconButton } from '@/components/ui/liquid-glass';
import { useIncognito } from '@/hooks/useIncognito';

/**
 * Header control for Incognito mode. While on, nothing about what the user
 * watches is stored: no library entries and no playback progress.
 */
export default function IncognitoToggle() {
  const { enabled, toggle } = useIncognito();

  return (
    <GlassIconButton
      onClick={() => {
        toggle();
        toast.success(enabled ? 'Incognito off' : 'Incognito on - nothing will be saved');
      }}
      size={36}
      active={enabled}
      aria-label="Incognito mode"
      aria-pressed={enabled}
      title="Incognito mode"
    >
      <VenetianMask className="w-4 h-4" />
    </GlassIconButton>
  );
}
