import { useEffect, useRef, type RefObject } from 'react'

export function Waveform({
  samples,
  active,
}: {
  samples: RefObject<Float32Array>
  active: boolean
}) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas = ref.current
    const context = canvas?.getContext('2d')
    if (!canvas || !context) return
    const draw = () => {
      const { width, height } = canvas.getBoundingClientRect()
      const ratio = window.devicePixelRatio || 1
      const scaledWidth = Math.round(width * ratio)
      const scaledHeight = Math.round(height * ratio)
      if (canvas.width !== scaledWidth || canvas.height !== scaledHeight) {
        canvas.width = scaledWidth
        canvas.height = scaledHeight
      }
      context.setTransform(ratio, 0, 0, ratio, 0, 0)
      context.clearRect(0, 0, width, height)
      const colors = getComputedStyle(canvas)
      const axis = colors.getPropertyValue('--wave-grid')
      const quiet = colors.getPropertyValue('--wave-idle')
      const signal = colors.getPropertyValue('--wave-active')
      context.fillStyle = axis
      for (let i = 1; i < 12; i++)
        context.fillRect(Math.floor((width * i) / 12), 6, 1, height - 12)
      context.fillRect(0, Math.floor(height / 2), width, 1)
      const values = samples.current
      const spacing = width / values.length
      context.fillStyle = active ? signal : quiet
      for (let i = 0; i < values.length; i++) {
        const bar = active ? 2 + values[i] * (height - 13) : 2
        context.fillRect(
          Math.round((i + 0.5) * spacing),
          (height - bar) / 2,
          Math.min(2, spacing * 0.55),
          bar,
        )
      }
    }
    const observer = new ResizeObserver(draw)
    observer.observe(canvas)
    const media = matchMedia('(prefers-color-scheme: dark)')
    media.addEventListener('change', draw)
    const theme = new MutationObserver(draw)
    theme.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme'],
    })
    draw()
    const timer = active ? window.setInterval(draw, 70) : undefined
    return () => {
      observer.disconnect()
      theme.disconnect()
      media.removeEventListener('change', draw)
      clearInterval(timer)
    }
  }, [samples, active])
  return (
    <canvas
      className="waveform"
      ref={ref}
      aria-label="Microphone waveform"
      role="img"
    />
  )
}
