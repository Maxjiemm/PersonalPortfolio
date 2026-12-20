import { Group, Layer, Line, Text } from 'react-konva';
import type { SlideNumberOverride, SlideNumberSettings } from '../store/editorStore';

const NUMBER_FONT_SIZE = 48;
const REFERENCE_SLIDE_HEIGHT = 1350;
const NUMBER_ARROW_GAP = 24;
const ARROW_HEAD_SIZE = 24;

interface SlideNumberLayerProps {
  slideCount: number;
  slideWidth: number;
  slideHeight: number;
  scale: number;
  settings: SlideNumberSettings;
  overrides: Record<number, SlideNumberOverride>;
}

export function SlideNumberLayer({
  slideCount,
  slideWidth,
  slideHeight,
  scale,
  settings,
  overrides,
}: SlideNumberLayerProps) {
  return (
    <Layer id="slide-number-layer" listening={false}>
      <Group scaleX={scale} scaleY={scale}>
        {Array.from({ length: slideCount }, (_, slideIndex) => {
          const override = overrides[slideIndex] ?? 'follow';
          const enabled = override === 'on' || (override === 'follow' && settings.enabled);
          if (!enabled) return null;

          const isFirstSlide = slideIndex === 0;
          const isLastSlide = slideIndex === slideCount - 1;
          const showNumber =
            settings.mode !== 'arrow' &&
            !(isFirstSlide && settings.hideNumberOnFirst) &&
            !(isLastSlide && settings.hideNumberOnLast);
          const showArrow =
            settings.mode !== 'number' &&
            !(isFirstSlide && settings.hideArrowOnFirst) &&
            !(isLastSlide && settings.hideArrowOnLast);
          if (!showNumber && !showArrow) return null;

          const label = String(slideIndex + settings.startNumber).padStart(2, '0');
          const fontSize = NUMBER_FONT_SIZE * settings.size;
          const textHeight = fontSize * 1.35;
          const numberWidth = label.length * fontSize * 0.6;
          const gap = showNumber && showArrow ? NUMBER_ARROW_GAP * settings.size : 0;
          const arrowWidth = showArrow ? settings.arrowLength * settings.size : 0;
          const totalWidth = numberWidth * Number(showNumber) + gap + arrowWidth;
          const localX = slideWidth - settings.margin - totalWidth;
          const x =
            slideIndex * slideWidth +
            Math.max(0, Math.min(slideWidth - totalWidth, localX));
          const textY = Math.max(
            0,
            Math.min(
              slideHeight - textHeight,
              (slideHeight * settings.positionY) / REFERENCE_SLIDE_HEIGHT,
            ),
          );
          const centerY = textY + textHeight / 2;
          const arrowStart = x + numberWidth * Number(showNumber) + gap;
          const arrowEnd = arrowStart + arrowWidth;
          const headSize = Math.min(ARROW_HEAD_SIZE * settings.size, arrowWidth * 0.24);
          const strokeWidth = Math.max(0.5, settings.lineThickness * settings.size);

          return (
            <Group key={`slide-number-${slideIndex}`} listening={false}>
              {showNumber && (
                <Text
                  x={x}
                  y={textY}
                  width={numberWidth}
                  height={textHeight}
                  text={label}
                  fontFamily="Oswald"
                  fontSize={fontSize}
                  fontStyle="500"
                  fill={settings.color}
                  align="left"
                  verticalAlign="middle"
                  wrap="none"
                  listening={false}
                  perfectDrawEnabled={false}
                />
              )}
              {showArrow && (
                <>
                  <Line
                    points={[arrowStart, centerY, arrowEnd, centerY]}
                    stroke={settings.color}
                    strokeWidth={strokeWidth}
                    lineCap="round"
                    listening={false}
                    perfectDrawEnabled={false}
                  />
                  <Line
                    points={[
                      arrowEnd - headSize,
                      centerY - headSize,
                      arrowEnd,
                      centerY,
                      arrowEnd - headSize,
                      centerY + headSize,
                    ]}
                    stroke={settings.color}
                    strokeWidth={strokeWidth}
                    lineCap="round"
                    lineJoin="round"
                    listening={false}
                    perfectDrawEnabled={false}
                  />
                </>
              )}
            </Group>
          );
        })}
      </Group>
    </Layer>
  );
}
