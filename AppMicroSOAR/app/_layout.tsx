import { useEffect, useRef } from "react";
import { Stack, router } from "expo-router";
import * as Notifications from "expo-notifications";
import { DarkTheme, ThemeProvider } from "@react-navigation/native";
import * as SystemUI from "expo-system-ui";
import { SafeAreaProvider } from "react-native-safe-area-context";
import Colors from "../styles/colors";

// Destellos blancos al navegar: las pantallas ya tenian fondo oscuro, pero
// lo que asoma mientras una se monta es lo que esta DETRAS:
//   1) la ventana nativa (blanca por default) -> SystemUI
//   2) los contenedores del navegador, que sin ThemeProvider usan el tema
//      claro de React Navigation -> ThemeProvider con los colores de la app
SystemUI.setBackgroundColorAsync(Colors.background);

// Push de incidentes (services/push.ts): tambien se muestra con la app abierta.
Notifications.setNotificationHandler({
    handleNotification: async () => ({
        shouldShowBanner: true,
        shouldShowList: true,
        shouldPlaySound: true,
        shouldSetBadge: false,
    }),
});

const theme = {
    ...DarkTheme,
    colors: {
        ...DarkTheme.colors,
        primary: Colors.primary,
        background: Colors.background,
        card: Colors.card,
        text: Colors.text,
        border: Colors.border,
    },
};

export default function Layout() {

    // Tocar la push abre ese incidente: con la app abierta, en segundo plano
    // o en arranque en frio. El ref evita volver a navegar en cada render.
    const lastResponse = Notifications.useLastNotificationResponse();
    const handled = useRef<string | null>(null);

    useEffect(() => {
        const request = lastResponse?.notification.request;
        const incidentId = request?.content.data?.incidentId;
        if (!request || incidentId == null || handled.current === request.identifier) return;
        handled.current = request.identifier;
        router.push({ pathname: "/incident", params: { id: String(incidentId) } });
    }, [lastResponse]);

    return (

        <ThemeProvider value={theme}>
            <SafeAreaProvider>
                <Stack
                    screenOptions={{
                        headerShown: false,
                        animation: "none"
                    }}
                />
            </SafeAreaProvider>
        </ThemeProvider>

    );

}
