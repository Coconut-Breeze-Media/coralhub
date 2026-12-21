<?php
// CoRR Hub app link previews. Batch 5 revision, based on the active WordPress snippet 86.
// Deactivate this snippet when deploying the full Coral Social API plugin.
if (defined('ABSPATH') && !class_exists('CBM_CoRR_App_Link_Previews', false)) {

final class CBM_CoRR_App_Link_Previews {

    /** Our own normalized preview cache (also used as a negative cache). */
    const PREVIEW_META_KEY = '_coral_link_preview';
    const PREVIEW_VERSION = 3;
    const PREVIEW_RETRY_SECONDS = 900;

    /** Max remote Open Graph fetches while serving a single REST request. */
    const LAZY_FETCH_BUDGET = 1;

    private $lazy_fetches = 0;

    public function __construct() {
        add_action('bp_activity_after_save', array($this, 'maybe_store_link_preview'), 20);
        add_action('rest_api_init', array($this, 'register_rest_fields'));
    }

    private function is_rest_request() {
        return defined('REST_REQUEST') && REST_REQUEST;
    }

    public function register_rest_fields() {
        if (!function_exists('bp_activity_get_meta')) {
            return;
        }

        // BP_REST_Activity_Endpoint uses bp_activity as its schema title.
        // Retain the original key for endpoints using the unprefixed type.
        register_rest_field(array('bp_activity', 'activity'), 'link_preview', array(
            'get_callback' => array($this, 'rest_get_link_preview'),
            'schema'       => array(
                'description' => __('Open Graph preview of the first link in the activity.', 'coral-social-api'),
                'type'        => array('object', 'null'),
                'context'     => array('view', 'edit'),
            ),
        ));
    }

    private function field_value($object, $key) {
        if (is_array($object)) {
            return isset($object[$key]) ? $object[$key] : null;
        }
        return isset($object->$key) ? $object->$key : null;
    }

    /** REST field callback: normalized preview or null. */
    public function rest_get_link_preview($object) {
        $id = (int) $this->field_value($object, 'id');
        $type = $this->field_value($object, 'type');
        if (!$id || 'activity_comment' === $type || 'activity_share' === $type) {
            return null;
        }

        $stored = bp_activity_get_meta($id, self::PREVIEW_META_KEY, true);
        $site = $this->get_site_link_preview($id, $website_owned);
        if ($site && $website_owned) return $site;
        if (!empty($site['image'])) {
            return $site;
        }
        $known = is_array($stored) && empty($stored['none']) ? $this->public_preview($stored) : null;
        if ($site && $known && $site['url'] !== $known['url']) {
            return $site;
        }
        $fallback = !empty($known['image']) ? $known : ($site ?: $known);
        if (!$fallback && !empty($stored['app_post']) && !empty($stored['url'])) {
            $fallback = $this->unavailable_preview($stored['url']);
        }
        if (!empty($fallback['image']) || $this->lazy_fetches >= self::LAZY_FETCH_BUDGET) {
            return $fallback;
        }

        // Read existing website cards without fetching or rewriting legacy posts.
        if (empty($stored['app_post'])) {
            return $fallback;
        }

        // A failed request or a text-only card must not suppress an image forever.
        if (($stored['preview_version'] ?? 0) === self::PREVIEW_VERSION
            && !empty($stored['retry_after']) && $stored['retry_after'] > time()) {
            return $fallback;
        }
        $content = $this->field_value($object, 'content');
        $html = is_array($content) ? ($content['raw'] ?? $content['rendered'] ?? '') : (string) $content;
        $url = $site['url'] ?? $this->first_url($html);
        if (!$url) {
            return $fallback;
        }

        $this->lazy_fetches++;
        $preview = $this->store_preview_for_url($id, $url, !empty($stored['app_post']));
        return $preview ? $this->public_preview($preview) : ($fallback ?: $this->unavailable_preview($url));
    }

    /** Youzify stores an encoded serialized array, including on older website posts. */
    private function youzify_preview($activity_id) {
        $data = bp_activity_get_meta($activity_id, 'url_preview', true);
        if (is_string($data) && '' !== $data) {
            $raw = is_serialized($data) ? $data : base64_decode($data, true);
            $data = $raw && is_serialized($raw) ? @unserialize($raw, array('allowed_classes' => false)) : null;
        }
        if (!is_array($data) || empty($data['link'])) {
            return null;
        }
        $data = array_filter($data, 'is_string');
        return $this->public_preview(array(
            'url'         => $data['link'] ?? '',
            'image'       => empty($data['use_thumbnail']) || 'off' === $data['use_thumbnail'] ? ($data['image'] ?? '') : '',
            'title'       => $data['title'] ?? '',
            'description' => $data['description'] ?? '',
            'site_name'   => $data['site'] ?? '',
        ));
    }

    /**
     * Youzify_Wall::get_activity_url_preview reads url_preview, not the
     * BuddyPress mirror. Only replace a value still identical to our last write.
     */
    private function sync_youzify_preview($id, $previous, $preview) {
        $existing = bp_activity_get_meta($id, 'url_preview', true);
        if ($existing && (!is_string($existing) || empty($previous['youzify_hash'])
            || !hash_equals($previous['youzify_hash'], hash('sha256', $existing)))) {
            return null;
        }
        if (!$preview) {
            if ($existing) {
                bp_activity_delete_meta($id, 'url_preview');
            }
            return null;
        }
        // The wall prints these strings directly, including a single-quoted src.
        $encoded = base64_encode(serialize(array(
            'use_thumbnail' => 'off',
            'link'          => $preview['url'],
            'url'           => $preview['url'],
            'image'         => str_replace("'", '%27', $preview['image']),
            'title'         => esc_html($preview['title']),
            'description'   => esc_html($preview['description']),
            'site'          => esc_html($preview['site_name']),
        )));
        bp_activity_update_meta($id, 'url_preview', $encoded);
        return hash('sha256', $encoded);
    }

    /**
     * Preview data saved by the website (BuddyPress/BuddyBoss/plugins), if
     * any, normalized to {url, title, description, image, site_name}.
     */
    private function get_site_link_preview($activity_id, &$website_owned = false) {
        $website_owned = false;
        $stored = bp_activity_get_meta($activity_id, self::PREVIEW_META_KEY, true);
        $native = $this->youzify_preview($activity_id);
        if ($native) {
            $raw = bp_activity_get_meta($activity_id, 'url_preview', true);
            $website_owned = !is_string($raw) || empty($stored['youzify_hash'])
                || !hash_equals($stored['youzify_hash'], hash('sha256', $raw));
            return $native;
        }

        $meta_keys = apply_filters('coral_link_preview_meta_keys', array(
            '_link_preview_data',
            'bp_activity_link_preview_data',
            '_bp_activity_link_preview',
            'bp_activity_link_preview',
            'link_preview',
        ));

        foreach ((array) $meta_keys as $meta_key) {
            $data = bp_activity_get_meta($activity_id, $meta_key, true);
            if (is_string($data) && '' !== $data) {
                $decoded = json_decode($data, true);
                $data = is_array($decoded) ? $decoded : maybe_unserialize($data);
            }
            if (!is_array($data) || empty($data['url'])) {
                continue;
            }

            $image = '';
            foreach (array('image', 'image_url', 'thumbnail', 'thumb', 'img') as $image_key) {
                if (!empty($data[$image_key]) && is_string($data[$image_key])) {
                    $image = $data[$image_key];
                    break;
                }
            }
            if (!$image && !empty($data['attachment_id'])) {
                $image = (string) wp_get_attachment_image_url((int) $data['attachment_id'], 'large');
            }
            if (!$image && !empty($data['images']) && is_array($data['images'])) {
                $image = (string) reset($data['images']);
            }

            $preview = $this->public_preview(array(
                'url'         => $data['url'],
                'title'       => isset($data['title']) ? $data['title'] : '',
                'description' => isset($data['description']) ? $data['description'] : '',
                'image'       => $image,
                'site_name'   => isset($data['site_name']) ? $data['site_name'] : '',
            ));
            if ($preview) {
                $website_owned = $meta_key !== apply_filters('coral_link_preview_mirror_meta_key', '_link_preview_data')
                    || !$this->owns_buddy_mirror($activity_id, $stored);
                return $preview;
            }
        }

        return null;
    }

    private function public_preview($data) {
        $url = isset($data['url']) ? esc_url_raw($data['url']) : '';
        $title = isset($data['title']) ? html_entity_decode(wp_strip_all_tags((string) $data['title']), ENT_QUOTES, 'UTF-8') : '';
        $description = isset($data['description']) ? html_entity_decode(wp_strip_all_tags((string) $data['description']), ENT_QUOTES, 'UTF-8') : '';
        $image = isset($data['image']) ? esc_url_raw((string) $data['image']) : '';

        if ($this->is_challenge_title($title) || $this->is_challenge_title($description)) return null;
        if (!$url || ('' === $title && '' === $description && '' === $image)) {
            return null;
        }

        return array(
            'url'         => $url,
            'title'       => $title,
            'description' => wp_trim_words($description, 50, '…'),
            'image'       => $image,
            'site_name'   => isset($data['site_name']) ? html_entity_decode(wp_strip_all_tags((string) $data['site_name']), ENT_QUOTES, 'UTF-8') : '',
        );
    }

    /**
     * After an activity is created/edited through REST (the app), fetch and
     * store a preview for its first link so the create response and the feed
     * already include it.
     */
    public function maybe_store_link_preview($activity) {
        if (!$this->is_rest_request() || !is_object($activity) || empty($activity->id)) {
            return;
        }
        if (!in_array($activity->type, apply_filters('coral_link_preview_activity_types', array('activity_update', 'activity_status', 'activity_photo')), true)) {
            return;
        }

        $url = $this->first_url($activity->content);
        $stored = bp_activity_get_meta($activity->id, self::PREVIEW_META_KEY, true);
        $stored_url = is_array($stored) && isset($stored['url']) ? $stored['url'] : null;

        if (!$url) {
            if (empty($stored['app_post'])) {
                return;
            }
            $this->sync_youzify_preview($activity->id, $stored, null);
            $mirror_key = apply_filters('coral_link_preview_mirror_meta_key', '_link_preview_data');
            if ($mirror_key && $this->owns_buddy_mirror($activity->id, $stored)) {
                bp_activity_delete_meta($activity->id, $mirror_key);
            }
            bp_activity_update_meta($activity->id, self::PREVIEW_META_KEY, array('none' => true, 'url' => ''));
            return;
        }

        if ($stored_url === $url && !empty($stored['app_post'])
            && ($stored['preview_version'] ?? 0) === self::PREVIEW_VERSION
            && (!empty($stored['none']) || $this->public_preview($stored))
            && (!empty($stored['image']) || ($stored['retry_after'] ?? 0) > time())) {
            return;
        }

        $this->store_preview_for_url($activity->id, $url, true);
    }

    /** Fetch Open Graph data for $url and save it on the activity. */
    private function store_preview_for_url($activity_id, $url, $app_post) {
        $previous = bp_activity_get_meta($activity_id, self::PREVIEW_META_KEY, true);
        $owns_mirror = $this->owns_buddy_mirror($activity_id, $previous);
        $mirror_key = apply_filters('coral_link_preview_mirror_meta_key', '_link_preview_data');

        $preview = $this->fetch_open_graph($url);

        if (!$preview && is_array($previous) && empty($previous['none']) && $url === ($previous['url'] ?? null)) {
            $preview = $this->public_preview($previous);
        }
        $state = array('app_post' => $app_post, 'preview_version' => self::PREVIEW_VERSION);
        if (empty($preview['image'])) {
            $state['retry_after'] = time() + self::PREVIEW_RETRY_SECONDS;
        }
        if ($app_post) {
            $state['youzify_hash'] = $this->sync_youzify_preview($activity_id, $previous, $preview ?: $this->unavailable_preview($url));
        }

        // Keep website edits; only update metadata still matching our last write.
        $display = $preview ?: $this->unavailable_preview($url);
        $state['mirrored'] = false;
        if ($mirror_key && ($owns_mirror || !bp_activity_get_meta($activity_id, $mirror_key, true))) {
            $mirror = array(
                'url' => $display['url'],
                'title' => $display['title'],
                'description' => $display['description'],
                'image_url' => $display['image'],
                'attachment_id' => 0,
            );
            bp_activity_update_meta($activity_id, $mirror_key, $mirror);
            $state['mirrored'] = true;
            $state['buddy_mirror'] = $mirror;
        }
        $preview = $state + ($preview ?: array('none' => true, 'url' => $url));
        bp_activity_update_meta($activity_id, self::PREVIEW_META_KEY, $preview);

        return empty($preview['none']) ? $preview : null;
    }

    /** First external link in activity content (anchor href or bare URL). */
    private function first_url($html) {
        if (!is_string($html) || '' === $html) {
            return null;
        }

        // Collect [offset => url] so the link that appears first wins.
        $candidates = array();
        if (preg_match_all('/<a\b([^>]*)>.*?<\/a>/is', $html, $anchors, PREG_OFFSET_CAPTURE)) {
            foreach ($anchors[1] as $index => $attributes) {
                // Skip @mention links BuddyPress adds to member profiles.
                if (preg_match('/class\s*=\s*["\'][^"\']*mention/i', $attributes[0])) {
                    continue;
                }
                if (preg_match('/href\s*=\s*["\']([^"\']+)["\']/i', $attributes[0], $href)) {
                    $candidates[$anchors[0][$index][1]] = html_entity_decode($href[1], ENT_QUOTES, 'UTF-8');
                }
            }
        }

        // Bare URLs outside anchors and tags.
        $masked = preg_replace_callback('/<a\b.*?<\/a>|<[^>]+>/is', function ($match) {
            return str_repeat(' ', strlen($match[0]));
        }, $html);
        if (preg_match_all('#\b(?:https?://|www\.)[^\s<>"\']+#i', $masked, $plain, PREG_OFFSET_CAPTURE)) {
            foreach ($plain[0] as $match) {
                $candidates[$match[1]] = rtrim(html_entity_decode($match[0], ENT_QUOTES, 'UTF-8'), '.,;:!?)]}');
            }
        }
        ksort($candidates);

        $site_host = wp_parse_url(home_url(), PHP_URL_HOST);
        foreach ($candidates as $candidate) {
            if (0 === stripos($candidate, 'www.')) {
                $candidate = 'https://' . $candidate;
            }
            $candidate = esc_url_raw(trim($candidate), array('http', 'https'));
            if (!$candidate) {
                continue;
            }
            $path = (string) wp_parse_url($candidate, PHP_URL_PATH);
            if (preg_match('/\.(jpe?g|png|gif|webp|svg)$/i', $path)) {
                continue;
            }
            $host = wp_parse_url($candidate, PHP_URL_HOST);
            if ($host === $site_host && (false !== strpos($path, '/members/') || false !== strpos($path, '/wp-content/'))) {
                continue;
            }
            return $candidate;
        }

        return null;
    }

    /** Fetch a page and read its Open Graph / Twitter / HTML meta. */
    private function fetch_open_graph($url) {
        $cache_key = 'coral_og_v' . self::PREVIEW_VERSION . '_' . md5($url);
        $cached = get_transient($cache_key);
        if (is_array($cached)) {
            return empty($cached['none']) ? $cached : null;
        }

        $response = wp_safe_remote_get($url, array(
            'timeout'             => 4,
            'redirection'         => 3,
            'limit_response_size' => 512 * 1024,
            'user-agent'          => 'Mozilla/5.0 (compatible; CoRRHubLinkPreview/1.0; +' . home_url('/') . ')',
            'headers'             => array('Accept' => 'text/html,application/xhtml+xml'),
        ));

        if (is_wp_error($response) || 200 !== (int) wp_remote_retrieve_response_code($response)) {
            set_transient($cache_key, array('none' => true), self::PREVIEW_RETRY_SECONDS);
            return null;
        }

        $content_type = (string) wp_remote_retrieve_header($response, 'content-type');
        if ($content_type && false === stripos($content_type, 'html')) {
            set_transient($cache_key, array('none' => true), self::PREVIEW_RETRY_SECONDS);
            return null;
        }

        $html = (string) wp_remote_retrieve_body($response);
        $meta = $this->parse_meta_tags($html);

        $title = $this->first_non_empty($meta, array('og:title', 'twitter:title'));
        if ('' === $title && preg_match('/<title[^>]*>(.*?)<\/title>/is', $html, $title_match)) {
            $title = trim($title_match[1]);
        }
        $description = $this->first_non_empty($meta, array('og:description', 'twitter:description', 'description'));
        if ($this->is_challenge_title($title) || $this->is_challenge_title($description)
            || preg_match('/(?:id=[\"\']challenge-form|\/cdn-cgi\/challenge-platform\/)/i', $html)) {
            set_transient($cache_key, array('none' => true), self::PREVIEW_RETRY_SECONDS);
            return null;
        }
        $image = $this->first_non_empty($meta, array('og:image:secure_url', 'og:image', 'og:image:url', 'twitter:image', 'twitter:image:src'));
        if (!$image && preg_match_all('/<link\b[^>]*>/i', $html, $links)) {
            foreach ($links[0] as $tag) {
                if (preg_match('/\brel\s*=\s*["\']image_src["\']/i', $tag)
                    && preg_match('/\bhref\s*=\s*["\']([^"\']+)["\']/i', $tag, $href)) {
                    $image = $href[1];
                    break;
                }
            }
        }
        // Some publishers only identify a lead image via schema.org.
        if (!$image && preg_match_all('/<(?:img|meta)\b[^>]*>/i', $html, $tags)) {
            foreach ($tags[0] as $tag) {
                if (preg_match('/\bitemprop\s*=\s*["\']image["\']/i', $tag)
                    && preg_match('/\s(?:content|src)\s*=\s*["\']([^"\']+)["\']/i', $tag, $src)) {
                    $image = $src[1];
                    break;
                }
            }
        }
        $image = html_entity_decode($image, ENT_QUOTES, 'UTF-8');
        if ($image && class_exists('WP_Http') && method_exists('WP_Http', 'make_absolute_url')) {
            $image = WP_Http::make_absolute_url($image, $url);
        }
        // Validate the image separately from the page it came from.
        $image = $image && wp_http_validate_url($image) ? esc_url_raw($image, array('https', 'http')) : '';
        $canonical = $this->first_non_empty($meta, array('og:url'));

        $preview = array(
            'url'         => $url,
            'title'       => html_entity_decode(wp_strip_all_tags($title), ENT_QUOTES, 'UTF-8'),
            'description' => html_entity_decode(wp_strip_all_tags($description), ENT_QUOTES, 'UTF-8'),
            'image'       => $image,
            'site_name'   => html_entity_decode(wp_strip_all_tags($this->first_non_empty($meta, array('og:site_name'))), ENT_QUOTES, 'UTF-8'),
            'canonical'   => $canonical ? esc_url_raw($canonical) : '',
            'fetched_at'  => time(),
        );

        if ('' === $preview['title'] && '' === $preview['description'] && '' === $preview['image']) {
            set_transient($cache_key, array('none' => true), self::PREVIEW_RETRY_SECONDS);
            return null;
        }

        set_transient($cache_key, $preview, DAY_IN_SECONDS);
        return $preview;
    }

    private function unavailable_preview($url) {
        return array('url' => $url, 'title' => 'Link preview unavailable', 'description' => '', 'image' => '', 'site_name' => (string) wp_parse_url($url, PHP_URL_HOST));
    }

    private function is_challenge_title($title) {
        $title = html_entity_decode(wp_strip_all_tags((string) $title), ENT_QUOTES, 'UTF-8');
        return (bool) preg_match('/^\s*(?:just a moment|attention required(?:\s*\|\s*cloudflare)?|access denied|checking your browser(?: before accessing .+)?|verify (?:you are|you\'re) human|security verification)[\s.!…]*$/iu', trim($title));
    }

    /** Recognize both the previous snippet's mirror and the new exact snapshot. */
    private function owns_buddy_mirror($id, $previous) {
        if (!is_array($previous)) return false;
        $key = apply_filters('coral_link_preview_mirror_meta_key', '_link_preview_data');
        if (!$key) return false;
        $existing = bp_activity_get_meta($id, $key, true);
        if (isset($previous['buddy_mirror'])) return $previous['buddy_mirror'] === $existing;
        if (empty($previous['mirrored'])) return false;
        return $existing === array(
            'url' => $previous['url'] ?? '',
            'title' => $previous['title'] ?? '',
            'description' => $previous['description'] ?? '',
            'image_url' => $previous['image'] ?? '',
            'attachment_id' => 0,
        );
    }

    private function first_non_empty($meta, $keys) {
        foreach ($keys as $key) {
            if (!empty($meta[$key])) {
                return trim($meta[$key]);
            }
        }
        return '';
    }

    /** Map of lower-cased meta property/name => content (first occurrence wins). */
    private function parse_meta_tags($html) {
        $meta = array();
        if (!preg_match_all('/<meta\b[^>]*>/i', $html, $tags)) {
            return $meta;
        }

        foreach ($tags[0] as $tag) {
            if (!preg_match('/\b(?:property|name)\s*=\s*["\']([^"\']+)["\']/i', $tag, $key)) {
                continue;
            }
            if (!preg_match('/\bcontent\s*=\s*("([^"]*)"|\'([^\']*)\')/i', $tag, $value)) {
                continue;
            }
            $name = strtolower(trim($key[1]));
            $content = isset($value[3]) && '' !== $value[3] ? $value[3] : $value[2];
            if (empty($meta[$name])) {
                $meta[$name] = $content;
            }
        }

        return $meta;
    }
}

// The regular plugin takes precedence if installed in the future.
add_action('init', static function () {
    if (function_exists('bp_activity_get_meta') && !class_exists('Coral_Activity_Enhancements')) {
        new CBM_CoRR_App_Link_Previews();
    }
}, 20);
}