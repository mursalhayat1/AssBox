import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import IncognitoToggle from '@/components/layouts/IncognitoToggle';
import { isIncognito, setIncognitoEnabled } from '@/lib/incognito';

beforeEach(() => setIncognitoEnabled(false));

describe('IncognitoToggle', () => {
  it('toggles incognito from the header control', () => {
    render(<IncognitoToggle />);
    const button = screen.getByRole('button', { name: 'Incognito mode' });
    expect(button.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(button);
    expect(isIncognito()).toBe(true);
    expect(button.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(button);
    expect(isIncognito()).toBe(false);
  });
});
