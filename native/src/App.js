import React, {useCallback, useEffect, useRef, useState} from 'react';
import {
  View, Text, Pressable, StatusBar, FlatList, TextInput, StyleSheet, BackHandler,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {Video, useTVEventHandler} from 'react-native-webos-core';
import settingsLib from './lib/settings';
import dataLib from './lib/data';

const SETTINGS_KEY = 'webos-iptv.native.settings.v1';

export default function App() {
  const [screen, setScreen] = useState('boot'); // boot | settings | grid | player
  const [settings, setSettings] = useState(null);
  const [channels, setChannels] = useState([]);
  const [groups, setGroups] = useState([]);
  const [selected, setSelected] = useState(0);
  const [playback, setPlayback] = useState(null);
  const [status, setStatus] = useState('Starting…');
  const [error, setError] = useState('');
  const active = useRef(true);
  const channelsRef = useRef([]);

  /* ---------- data ---------- */

  const loadData = useCallback(async (s) => {
    setStatus('Connecting…');
    setError('');
    try {
      const result = await dataLib.loadData(s);
      if (!active.current) return;
      channelsRef.current = result.channels;
      setChannels(result.channels);
      setGroups(result.groups || []);
      setStatus('');
      setScreen('grid');
    } catch (e) {
      if (!active.current) return;
      setError(e && e.message ? e.message : String(e));
      setStatus('');
      setScreen('settings');
    }
  }, []);

  // first boot: restore settings, load data or show settings
  useEffect(() => {
    active.current = true;
    (async () => {
      const saved = await settingsLib.load(AsyncStorage);
      if (!active.current) return;
      setSettings(saved);
      if (!settingsLib.isConfigured(saved)) {
        setScreen('settings');
        setStatus('Enter your server details to begin.');
        return;
      }
      await loadData(saved);
    })();
    return () => { active.current = false; };
  }, [loadData]);

  /* ---------- remote ---------- */

  useTVEventHandler(event => {
    if (!event || event.eventKeyAction !== 0) return;
    const key = event.eventType;
    if (screen === 'grid') {
      if (key === 'up' || key === 'channelUp') { setSelected(v => Math.max(0, v - 1)); }
      else if (key === 'down' || key === 'channelDown') { setSelected(v => Math.min(channelsRef.current.length - 1, v + 1)); }
      else if (key === 'select') {
        const channel = channelsRef.current[selected];
        if (channel) {
          setPlayback({ channel });
          setScreen('player');
        }
      } else if (key === 'back') { setScreen('settings'); }
    } else if (screen === 'player' && (key === 'back' || key === 'left')) {
      setPlayback(null);
      setScreen('grid');
    }
  });

  return (
    <View style={styles.root}>
      <StatusBar hidden />
      {screen === 'boot' && <View style={styles.center}><Text style={styles.big}>IPTV Player</Text><Text style={styles.dim}>{status}</Text></View>}
      {screen === 'settings' && (
        <SettingsScreen
          settings={settings || settingsLib.defaults()}
          error={error}
          onSave={async (draft) => {
            const saved = await settingsLib.save(draft, AsyncStorage);
            if (!active.current) return;
            setSettings(saved);
            await loadData(saved);
          }}
        />
      )}
      {screen === 'grid' && (
        <GridScreen
          channels={channels}
          groups={groups}
          selected={selected}
          onSelect={(i) => setSelected(i)}
          onOpen={(channel) => { setPlayback({ channel }); setScreen('player'); }}
          onOpenSettings={() => setScreen('settings')}
        />
      )}
      {screen === 'player' && playback && (
        <PlayerScreen
          channel={playback.channel}
          settings={settings}
          onBack={() => { setPlayback(null); setScreen('grid'); }}
        />
      )}
    </View>
  );
}

/* ---------- settings screen ---------- */

function SettingsScreen({ settings, error, onSave }) {
  const [draft, setDraft] = useState(settings);
  const [status, setStatus] = useState('');
  const source = draft.playlistSource || 'api';

  useEffect(() => { setDraft(settings); }, [settings]);

  async function save() {
    if (source === 'm3u' && !String(draft.playlistUrl || '').trim()) { setStatus('Enter the Playlist URL.'); return; }
    if (source === 'xtreme' && (!String(draft.serverUrl || '').trim() || !String(draft.username || '').trim() || !String(draft.password || ''))) {
      setStatus('Enter server URL, XC username and password.'); return;
    }
    setStatus('Loading channels…');
    await onSave(draft);
  }

  return (
    <View style={styles.scrollViewSettings}>
      <Text style={styles.title}>IPTV Player — Setup</Text>
      <Text style={styles.dim}>Choose your playlist source.</Text>
      <View style={styles.row}>
        {['xtreme', 'm3u'].map(s => (
          <Pressable key={s} onPress={() => setDraft({ ...draft, playlistSource: s })} style={[styles.sourceBtn, source === s && styles.sourceBtnActive]}>
            <Text style={[styles.sourceBtnText, source === s && styles.sourceBtnTextActive]}>{s === 'xtreme' ? 'XTREME Codes' : 'M3U playlist'}</Text>
          </Pressable>
        ))}
      </View>
      {source === 'xtreme' && (
        <>
          <LabeledInput label="Server URL" value={draft.serverUrl} onChangeText={v => setDraft({ ...draft, serverUrl: v })} placeholder="http://192.168.1.10:9191" />
          <LabeledInput label="Username" value={draft.username} onChangeText={v => setDraft({ ...draft, username: v })} placeholder="XC username" />
          <LabeledInput label="Password" value={draft.password} onChangeText={v => setDraft({ ...draft, password: v })} placeholder="XC password" secureTextEntry />
        </>
      )}
      {source === 'm3u' && (
        <LabeledInput label="Playlist URL" value={draft.playlistUrl} onChangeText={v => setDraft({ ...draft, playlistUrl: v })} placeholder="http://192.168.1.10:9191/output/m3u" />
      )}
      {source === 'api' && (
        <Text style={styles.dim}>Dispatcharr API source is not yet ported to the native build — use XTREME Codes or M3U.</Text>
      )}
      {status ? <Text style={styles.statusText}>{status}</Text> : null}
      {error ? <Text style={styles.errorText}>{error}</Text> : null}
      <Pressable onPress={save} style={({ focused }) => [styles.primaryBtn, focused && styles.primaryBtnActive]}>
        <Text style={styles.primaryBtnText}>Load channels</Text>
      </Pressable>
    </View>
  );
}

function LabeledInput({ label, value, onChangeText, placeholder, secureTextEntry }) {
  return (
    <View style={styles.field}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <TextInput
        style={styles.input}
        value={value || ''}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor="#8a94a6"
        secureTextEntry={!!secureTextEntry}
        autoCapitalize="none"
        autoCorrect={false}
      />
    </View>
  );
}

/* ---------- grid screen ---------- */

function GridScreen({ channels, groups, selected, onSelect, onOpen, onOpenSettings }) {
  const groupName = (channel) => {
    if (!channel) return null;
    if (channel.groupName) return channel.groupName;
    if (channel.channel_group_id != null && groups && groups[String(channel.channel_group_id)]) return groups[String(channel.channel_group_id)];
    return null;
  };
  return (
    <View style={styles.root}>
      <View style={styles.header}>
        <Text style={styles.headerTitle}>Channels</Text>
        <Text style={styles.headerSub}>{channels.length} channels</Text>
        <Pressable onPress={onOpenSettings} style={styles.headerBtn} accessibilityLabel="Settings">
          <Text style={styles.headerBtnText}>Settings</Text>
        </Pressable>
      </View>
      <FlatList
        data={channels}
        keyExtractor={(c, i) => String(c.id != null ? c.id : i)}
        contentContainerStyle={styles.listContent}
        keyboardShouldPersistTaps="handled"
        renderItem={({ item, index }) => {
          const isSel = index === selected;
          return (
            <Pressable
              onPress={() => { onSelect(index); onOpen(item); }}
              style={({ focused }) => [styles.channelCard, isSel && styles.channelCardSelected, focused && styles.channelCardFocused]}
              onFocus={() => onSelect(index)}
              showFocusGuide={false}
            >
              <Text style={styles.channelNum}>{item.channel_number != null ? item.channel_number : index + 1}</Text>
              <View style={styles.channelInfo}>
                <Text style={styles.channelName}>{item.effective_name || item.name || 'Channel'}</Text>
                {groupName(item) ? <Text style={styles.channelGroup}>{groupName(item)}</Text> : null}
              </View>
            </Pressable>
          );
        }}
      />
    </View>
  );
}

/* ---------- player screen ---------- */

function PlayerScreen({ channel, settings, onBack }) {
  const [playing, setPlaying] = useState(true);
  const client = settings ? dataLib.makeClient(settings) : null;
  const url = client ? client.streamUrl(channel) : null;
  useTVEventHandler(event => {
    if (!event || event.eventKeyAction !== 0) return;
    if (event.eventType === 'back' || event.eventType === 'left') onBack();
    if (event.eventType === 'playPause') setPlaying(v => !v);
  });
  if (!url) return <View style={styles.center}><Text style={styles.big}>Unavailable</Text></View>;
  return (
    <View style={styles.playerRoot}>
      <Video
        style={styles.video}
        source={{ uri: url }}
        paused={!playing}
        onError={(e) => console.log('video error', e)}
      />
      <View style={styles.playerBar}>
        <Text style={styles.playerChan}>{channel.effective_name || channel.name || 'Channel'}</Text>
        <Pressable onPress={onBack} style={styles.barBtn}><Text style={styles.barBtnText}>Back</Text></Pressable>
        <Pressable onPress={() => setPlaying(v => !v)} style={styles.barBtn}><Text style={styles.barBtnText}>{playing ? 'Pause' : 'Play'}</Text></Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#0b1016' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: '#0b1016' },
  big: { color: '#e8edf5', fontSize: 40, fontWeight: '700' },
  dim: { color: '#9aa6b8', fontSize: 20, marginTop: 8 },
  scrollViewSettings: { flex: 1, padding: 48, justifyContent: 'center', backgroundColor: '#0b1016' },
  title: { color: '#e8edf5', fontSize: 42, fontWeight: '700', marginBottom: 14 },
  row: { flexDirection: 'row', marginTop: 28 },
  sourceBtn: { paddingVertical: 14, paddingHorizontal: 28, marginRight: 16, borderRadius: 8, backgroundColor: '#1c2733', borderWidth: 1, borderColor: '#33414f' },
  sourceBtnActive: { backgroundColor: '#33414f', borderColor: '#4fc3f7' },
  sourceBtnText: { color: '#c6d2e0', fontSize: 24, fontWeight: '600' },
  sourceBtnTextActive: { color: '#ffffff' },
  field: { marginTop: 20 },
  fieldLabel: { color: '#9aa6b8', fontSize: 20, marginBottom: 6, fontWeight: '600' },
  input: { color: '#ffffff', fontSize: 26, backgroundColor: '#1c2733', borderWidth: 1, borderColor: '#33414f', borderRadius: 8, paddingHorizontal: 18, paddingVertical: 14 },
  statusText: { color: '#ffcf6b', fontSize: 22, marginTop: 18 },
  errorText: { color: '#ff9d9d', fontSize: 22, marginTop: 14 },
  primaryBtn: { marginTop: 26, alignSelf: 'flex-start', backgroundColor: '#2f8cce', paddingVertical: 18, paddingHorizontal: 42, borderRadius: 10 },
  primaryBtnActive: { backgroundColor: '#3aa0f0', borderColor: '#9cd4ff' },
  primaryBtnText: { color: '#ffffff', fontSize: 26, fontWeight: '700' },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 48, paddingTop: 32, paddingBottom: 18, backgroundColor: '#0e141d' },
  headerTitle: { color: '#ffffff', fontSize: 34, fontWeight: '700', flex: 1 },
  headerSub: { color: '#9aa6b8', fontSize: 22, marginRight: 24 },
  headerBtn: { backgroundColor: '#1c2733', borderRadius: 8, paddingHorizontal: 22, paddingVertical: 12 },
  headerBtnText: { color: '#e8edf5', fontSize: 22, fontWeight: '600' },
  listContent: { padding: 24 },
  channelCard: { flexDirection: 'row', alignItems: 'center', paddingVertical: 18, paddingHorizontal: 24, marginHorizontal: 24, marginVertical: 6, backgroundColor: '#161d28', borderRadius: 10, borderWidth: 1, borderColor: '#222c3a' },
  channelCardSelected: { backgroundColor: '#223047', borderColor: '#4fc3f7' },
  channelCardFocused: { borderColor: '#9cd4ff' },
  channelNum: { color: '#7f8ba0', fontSize: 22, fontWeight: '700', minWidth: 70 },
  channelInfo: { flex: 1 },
  channelName: { color: '#ffffff', fontSize: 26, fontWeight: '700' },
  channelGroup: { color: '#7f8ba0', fontSize: 20, marginTop: 4 },
  playerRoot: { flex: 1, backgroundColor: '#000000' },
  video: { flex: 1 },
  playerBar: { flexDirection: 'row', alignItems: 'center', padding: 20, backgroundColor: '#0d1117' },
  playerChan: { color: '#ffffff', fontSize: 26, fontWeight: '700', flex: 1 },
  barBtn: { backgroundColor: '#1c2733', borderRadius: 8, paddingHorizontal: 26, paddingVertical: 12, marginLeft: 14 },
  barBtnText: { color: '#ffffff', fontSize: 22, fontWeight: '600' },
});
