import { render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Silk from '@/components/ui/Silk';

let shouldThrow = false;

vi.mock('@react-three/fiber', () => ({
  Canvas: () => {
    if (shouldThrow) throw new Error('Error creating WebGL context.');
    return <canvas data-testid="silk-canvas" />;
  },
  useFrame: () => {},
  useThree: () => ({ viewport: { width: 1, height: 1 } }),
}));

const fallback = () => document.querySelector('[data-silk-fallback="true"]');

const swallowUnexpectedError = (event: ErrorEvent) => event.preventDefault();

describe('Silk WebGL fallback', () => {
  let getContextSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    shouldThrow = false;
    getContextSpy = vi.spyOn(HTMLCanvasElement.prototype, 'getContext');
    window.addEventListener('error', swallowUnexpectedError);
  });

  afterEach(() => {
    window.removeEventListener('error', swallowUnexpectedError);
    getContextSpy.mockRestore();
  });

  it('renders the static fallback when WebGL is unavailable', () => {
    getContextSpy.mockReturnValue(null);

    render(<Silk color="#4a5562" />);

    expect(fallback()).toBeInTheDocument();
    expect(screen.queryByTestId('silk-canvas')).not.toBeInTheDocument();
  });

  it('renders the canvas and releases the probe context when WebGL is available', () => {
    const loseContext = vi.fn();
    getContextSpy.mockReturnValue({
      getExtension: () => ({ loseContext }),
    } as unknown as WebGLRenderingContext);

    render(<Silk />);

    expect(screen.getByTestId('silk-canvas')).toBeInTheDocument();
    expect(fallback()).not.toBeInTheDocument();
    expect(loseContext).toHaveBeenCalled();
  });

  it('contains renderer creation errors inside the Silk boundary', () => {
    getContextSpy.mockReturnValue({
      getExtension: () => ({ loseContext: vi.fn() }),
    } as unknown as WebGLRenderingContext);
    shouldThrow = true;
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});

    render(<Silk />);

    expect(fallback()).toBeInTheDocument();
    expect(screen.queryByTestId('silk-canvas')).not.toBeInTheDocument();
    consoleError.mockRestore();
  });
});
