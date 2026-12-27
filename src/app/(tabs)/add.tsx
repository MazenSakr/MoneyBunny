import { Redirect } from 'expo-router';

// The + tab opens the add sheet instead of navigating here.
export default function Add() {
  return <Redirect href="/new" />;
}
