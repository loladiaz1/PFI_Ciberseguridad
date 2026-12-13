import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import Constants from 'expo-constants';
import { Platform } from 'react-native';
import { http } from './http';

// Push de incidentes nuevos (orchestrator/src/push.js). Se suma al refresco
// de la lista, no lo reemplaza: nada de esto lanza, un fallo de push no puede
// impedir el login ni el logout.
export async function registerForPush(): Promise<void> {
  try {
    if (!Device.isDevice) return;

    // Android 13+: sin canal creado no aparece el dialogo de permiso.
    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync('incidents', {
        name: 'Incidentes',
        importance: Notifications.AndroidImportance.MAX,
      });
    }

    let { granted } = await Notifications.getPermissionsAsync();
    if (!granted) ({ granted } = await Notifications.requestPermissionsAsync());
    if (!granted) return;

    const projectId = Constants.expoConfig?.extra?.eas?.projectId;
    const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId });
    await http.put('/api/v1/me/push-token', { token });
  } catch (err) {
    console.warn('No se pudo registrar la push:', err);
  }
}

// Antes de borrar el JWT: sin sesion el DELETE da 401.
export async function unregisterPush(): Promise<void> {
  try {
    await http.delete('/api/v1/me/push-token');
  } catch (err) {
    console.warn('No se pudo desregistrar la push:', err);
  }
}
