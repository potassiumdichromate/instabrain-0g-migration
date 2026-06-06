import * as Haptics from 'expo-haptics';
import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  FlatList,
  NativeScrollEvent,
  NativeSyntheticEvent,
  Pressable,
  StyleSheet,
  View,
  useWindowDimensions,
} from 'react-native';

import { SCENARIOS, type ScenarioDef, type ScenarioId } from '@/constants/scenarios';
import { BORDER, M } from '@/constants/theme';

import { PixelText } from '../ui/PixelText';

const ITEM_WIDTH = 140;

export interface ScenarioDialProps {
  value: ScenarioId;
  onChange: (id: ScenarioId) => void;
  userLv?: number;
  /** Filtered scenario list. Defaults to all SCENARIOS when omitted. */
  scenarios?: readonly ScenarioDef[];
}

/**
 * Scenario switcher — swipe OR tap to change.
 * - Each label is a Pressable: tapping a non-active item snaps to it.
 * - Dot indicators at the bottom are also Pressable.
 * - All chrome stays inside the bordered box (no absolute elements outside).
 */
export function ScenarioDial({ value, onChange, userLv = 99, scenarios = SCENARIOS }: ScenarioDialProps) {
  const { t } = useTranslation();
  const { width } = useWindowDimensions();
  const sidePad = (width - ITEM_WIDTH) / 2;
  const listRef = useRef<FlatList>(null);
  const [activeIdx, setActiveIdx] = useState(
    Math.max(0, scenarios.findIndex((s) => s.id === value))
  );

  // Sync scroll when value changes externally (e.g. friends flag gate)
  useEffect(() => {
    const idx = scenarios.findIndex((s) => s.id === value);
    if (idx >= 0 && idx !== activeIdx) {
      listRef.current?.scrollToIndex({ index: idx, animated: true });
      setActiveIdx(idx);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  const goTo = (idx: number) => {
    const clamped = Math.max(0, Math.min(scenarios.length - 1, idx));
    listRef.current?.scrollToIndex({ index: clamped, animated: true });
    if (clamped !== activeIdx) {
      setActiveIdx(clamped);
      Haptics.selectionAsync();
      onChange(scenarios[clamped].id);
    }
  };

  const handleMomentumEnd = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const x = e.nativeEvent.contentOffset.x;
    const idx = Math.round(x / ITEM_WIDTH);
    const clamped = Math.max(0, Math.min(scenarios.length - 1, idx));
    if (clamped !== activeIdx) {
      setActiveIdx(clamped);
      Haptics.selectionAsync();
      onChange(scenarios[clamped].id);
    }
  };

  return (
    <View style={styles.wrap}>
      <FlatList
        ref={listRef}
        horizontal
        data={scenarios}
        keyExtractor={(s) => s.id}
        snapToInterval={ITEM_WIDTH}
        decelerationRate="fast"
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ paddingHorizontal: sidePad }}
        initialScrollIndex={activeIdx}
        getItemLayout={(_, i) => ({
          length: ITEM_WIDTH,
          offset: ITEM_WIDTH * i,
          index: i,
        })}
        onMomentumScrollEnd={handleMomentumEnd}
        renderItem={({ item, index }) => {
          const active = index === activeIdx;
          const locked = item.unlockAtLv > userLv;
          const label = locked
            ? `[LV${item.unlockAtLv}]`
            : item.comingSoon
            ? `${t(item.nameKey).toUpperCase()} [DEMO]`
            : item.beta
            ? `${t(item.nameKey).toUpperCase()}${t('scenarios.betaLabel')}`
            : t(item.nameKey).toUpperCase();
          return (
            <Pressable
              onPress={() => { if (!locked) goTo(index); }}
              style={[styles.item, { width: ITEM_WIDTH }]}
            >
              <View style={[styles.chip, active && styles.chipActive]}>
                <PixelText
                  variant="caption"
                  style={[
                    styles.label,
                    active ? styles.labelActive : styles.labelInactive,
                    locked && styles.labelLocked,
                  ]}
                >
                  {label}
                </PixelText>
              </View>
            </Pressable>
          );
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    paddingVertical: 4,
    borderBottomWidth: BORDER,
    borderColor: M.ink,
    backgroundColor: M.paper,
  },
  item: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 3,
  },
  chip: {
    paddingHorizontal: 10,
    paddingVertical: 3,
  },
  chipActive: {
    backgroundColor: M.ink,
  },
  label: {
    textAlign: 'center',
    letterSpacing: 1,
    fontSize: 12,
  },
  labelActive: {
    color: M.paper,
  },
  labelInactive: {
    color: '#00000038',
  },
  labelLocked: {
    color: '#00000020',
  },
});
