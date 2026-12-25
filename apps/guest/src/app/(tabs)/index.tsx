import { POPULAR_CITIES } from "@resovia/core/marketplace";
import { router } from "expo-router";
import { useState } from "react";
import { Image, Pressable, StyleSheet, View } from "react-native";
import mark from "../../../assets/mark.png";
import { ResultCard } from "../../components/result-card";
import { StayForm } from "../../components/stay-form";
import { Banner, Button, Card, Empty, Field, Loading, Txt, Screen } from "../../components/ui";
import { defaultStay, stayQuery, todayInDhaka, type Stay } from "../../lib/guest";
import { useLoad } from "../../lib/hooks";
import { useI18n } from "../../lib/i18n";
import { useSession } from "../../lib/session";
import { stayParams } from "../../lib/stay-params";
import { colors } from "../../lib/theme";
import type { SearchResponse, SearchSort } from "../../lib/types";

const SORTS: SearchSort[] = ["recommended", "price_low", "price_high", "rating"];

/** Search by city or area, dates and guests; results sorted and paged by the server. */
export default function Explore() {
  const { api } = useSession();
  const { t, locale } = useI18n();
  const today = todayInDhaka();
  const [draft, setDraft] = useState("");
  const [stay, setStay] = useState<Stay>(() => defaultStay(today));
  const [query, setQuery] = useState({ q: "", stay, sort: "recommended" as SearchSort });
  const [pages, setPages] = useState(1);

  const results = useLoad(async () => {
    const all: SearchResponse[] = [];
    for (let page = 1; page <= pages; page++) {
      all.push(
        await api.get<SearchResponse>("/marketplace/search", {
          q: query.q,
          sort: query.sort,
          page,
          ...stayQuery(query.stay),
        }),
      );
    }
    const last = all[all.length - 1]!;
    return { ...last, items: all.flatMap((r) => r.items) };
  }, [query, pages]);

  const search = (q = draft) => {
    setPages(1);
    setQuery({ q: q.trim(), stay, sort: query.sort });
  };
  const data = results.data;

  return (
    <Screen
      left={
        <Image
          source={mark}
          style={{ width: 36, height: 36 }}
          resizeMode="contain"
          accessibilityLabel="Resovia"
        />
      }
      title={t("search.title")}
      subtitle={t("search.subtitle")}
      refreshing={results.loading && Boolean(data)}
      onRefresh={() => void results.reload()}
      offline={results.offline}
    >
      <Card>
        <Field
          label={t("search.where")}
          placeholder={t("search.wherePlaceholder")}
          value={draft}
          onChangeText={setDraft}
          returnKeyType="search"
          onSubmitEditing={() => search()}
          testID="where"
        />
        <StayForm stay={stay} onChange={setStay} today={today} />
        <Button label={t("search.submit")} onPress={() => search()} />
      </Card>

      {!query.q ? (
        <View style={{ gap: 8 }}>
          <Txt weight="bold">{t("search.popular")}</Txt>
          <View style={styles.wrap}>
            {POPULAR_CITIES.map((c) => (
              <Pressable
                key={c.key}
                onPress={() => {
                  setDraft(c[locale]);
                  search(c.en);
                }}
                style={styles.pill}
              >
                <Txt size={13} weight="medium" style={{ color: colors.primary }}>
                  {c[locale]}
                </Txt>
              </Pressable>
            ))}
          </View>
        </View>
      ) : null}

      <View style={styles.wrap}>
        {SORTS.map((s) => {
          const on = s === query.sort;
          return (
            <Pressable
              key={s}
              accessibilityRole="radio"
              accessibilityState={{ selected: on }}
              onPress={() => {
                setPages(1);
                setQuery({ ...query, sort: s });
              }}
              style={[styles.pill, on && styles.pillOn]}
            >
              <Txt
                size={13}
                weight="medium"
                style={{ color: on ? colors.primaryForeground : colors.foreground }}
              >
                {t(`sort.${s}`)}
              </Txt>
            </Pressable>
          );
        })}
      </View>

      {results.error && !results.offline ? <Banner tone="danger">{results.error}</Banner> : null}
      {!data && results.loading ? <Loading /> : null}
      {data ? (
        <>
          <Txt muted size={13}>
            {t("search.results", { count: data.total })}
          </Txt>
          {data.items.length === 0 ? <Empty text={t("search.none")} /> : null}
          {data.items.map((item) => (
            <ResultCard
              key={item.slug}
              item={item}
              onPress={() =>
                router.push({
                  pathname: "/property/[slug]",
                  params: { slug: item.slug, ...stayParams(query.stay) },
                })
              }
            />
          ))}
          {data.items.length < data.total ? (
            <Button
              variant="secondary"
              label={t("search.more")}
              loading={results.loading}
              onPress={() => setPages((p) => p + 1)}
            />
          ) : null}
        </>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  wrap: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  pill: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.card,
  },
  pillOn: { backgroundColor: colors.primary, borderColor: colors.primary },
});
