'use client';

import { createElement, useContext } from 'react';
import { PackageContext } from './context.js';

export const PackageValue = () =>
  createElement('p', { 'data-testid': 'package-value' }, useContext(PackageContext));
