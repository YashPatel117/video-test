import React, {useMemo} from 'react';
import type {CalculateMetadataFunction} from 'remotion';
import {PlanSchema, type CaptionsFile, type Plan, type PlanInput} from '../../../pipeline/schema';
import {layoutSegments, longSegments, shortSegments, FPS} from '../lib/timeline';
import {VideoTimeline} from './VideoTimeline';

export type VideoProps = {
  plan: PlanInput;
  captions?: CaptionsFile;
  brandName?: string;
  /** Short composition only: which plan.shorts[] entry to render (defaults to the first). */
  shortId?: string;
};

const DEFAULT_BRAND = 'Breaking Nautanki';

/** zod-validated plan; calculateMetadata stores the parsed version back into props. */
const parse = (plan: PlanInput): Plan => PlanSchema.parse(plan);

export const LongVideo: React.FC<VideoProps> = ({plan, captions, brandName}) => {
  const parsed = useMemo(() => parse(plan), [plan]);
  const segments = useMemo(() => longSegments(parsed), [parsed]);
  return <VideoTimeline plan={parsed} segments={segments} captions={captions} format="landscape" brandName={brandName ?? DEFAULT_BRAND} />;
};

export const Short: React.FC<VideoProps> = ({plan, captions, brandName, shortId}) => {
  const parsed = useMemo(() => parse(plan), [plan]);
  const id = shortId ?? parsed.shorts[0]?.id;
  const segments = useMemo(() => (id ? shortSegments(parsed, id) : []), [parsed, id]);
  return <VideoTimeline plan={parsed} segments={segments} captions={captions} format="portrait" brandName={brandName ?? DEFAULT_BRAND} />;
};

export const calcLong: CalculateMetadataFunction<VideoProps> = ({props}) => {
  const plan = parse(props.plan);
  const {durationInFrames} = layoutSegments(longSegments(plan), FPS);
  return {durationInFrames, fps: FPS, props: {...props, plan}};
};

export const calcShort: CalculateMetadataFunction<VideoProps> = ({props}) => {
  const plan = parse(props.plan);
  const id = props.shortId ?? plan.shorts[0]?.id;
  if (!id) throw new Error('Plan has no shorts[] — nothing to render for the Short composition');
  const {durationInFrames} = layoutSegments(shortSegments(plan, id), FPS);
  return {durationInFrames, fps: FPS, props: {...props, plan, shortId: id}};
};
