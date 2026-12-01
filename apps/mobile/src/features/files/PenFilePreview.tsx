import { parsePenDocument, renderPenArtboard } from "@t3tools/shared/penPreview";
import { useGT } from "gt-react-native";
import { useMemo, useState } from "react";
import { Platform, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { WebView } from "react-native-webview";

import { AppText as Text } from "../../components/ui/AppText";
import { ControlPill } from "../../components/ui/ControlPill";
import { EmptyState } from "../../components/ui/EmptyState";
import { useNativeColumnLayoutMetrics } from "../../native/native-layout-metrics";
import { FilePreviewNotice } from "./FilePreviewFeedback";

export function PenFilePreview({ contents }: { readonly contents: string | null }) {
  const gt = useGT();
  const document = useMemo(
    () => (contents === null ? null : parsePenDocument(contents)),
    [contents],
  );
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const artboards = document?.artboards;
  const index = Math.max(0, artboards?.findIndex(({ id }) => id === selectedId) ?? 0);
  const artboard = artboards?.[index];
  const preview = useMemo(
    () => (document && artboard ? renderPenArtboard(document, artboard) : null),
    [document, artboard],
  );
  const insets = useSafeAreaInsets();
  const column = useNativeColumnLayoutMetrics();
  const headerInset = Platform.OS === "ios" ? (column?.safeArea.top ?? insets.top) : 0;

  if (!preview || !artboard || !artboards) {
    return (
      <View className="flex-1 items-center justify-center bg-sheet px-6">
        <EmptyState
          title={gt("Pen preview unavailable")}
          detail={
            contents === null
              ? gt("This file is too large to preview. Open Source to read it.")
              : document
                ? gt("This Pen file has no artboards.")
                : gt("The Pen file format is invalid or unsupported.")
          }
        />
      </View>
    );
  }

  const previous = artboards[index - 1];
  const next = artboards[index + 1];
  return (
    <View className="flex-1 bg-sheet" style={{ paddingTop: headerInset }}>
      {artboards.length > 1 ? (
        <View className="flex-row items-center gap-2 border-b border-border px-3 py-2">
          <ControlPill
            icon="chevron.left"
            accessibilityLabel={gt("Previous artboard")}
            disabled={!previous}
            onPress={() => setSelectedId(previous?.id ?? null)}
          />
          <Text className="flex-1 text-center text-sm text-foreground" numberOfLines={2}>
            {artboard.label}
          </Text>
          <ControlPill
            icon="chevron.right"
            accessibilityLabel={gt("Next artboard")}
            disabled={!next}
            onPress={() => setSelectedId(next?.id ?? null)}
          />
        </View>
      ) : null}
      {preview.partial ? (
        <FilePreviewNotice>{gt("Some layers could not be rendered.")}</FilePreviewNotice>
      ) : null}
      <WebView
        key={artboard.id}
        accessibilityLabel={artboard.label}
        source={{ html: preview.html }}
        originWhitelist={["*"]}
        onShouldStartLoadWithRequest={({ url }) => url === "about:blank"}
        javaScriptEnabled={false}
        allowFileAccess={false}
        setSupportMultipleWindows={false}
        textZoom={100}
      />
    </View>
  );
}
